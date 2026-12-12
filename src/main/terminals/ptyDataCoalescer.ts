/** The most one flush sends for one pty, in UTF-16 units; the rest waits for the next tick. */
export const FLUSH_CAP = 256 * 1024

/** A pty that flushed within this many ms has its next flush held to the end of the window. */
export const PTY_FLUSH_WINDOW_MS = 8

function isHighSurrogate(code: number): boolean { return code >= 0xd800 && code <= 0xdbff }

export interface PtyDataCoalescerOptions {
  /** Called with the concatenated chunks for one pty, at most once per scheduled flush. */
  onFlush: (id: string, data: string) => void
  /** Injectable for tests; defaults to `setImmediate`. */
  schedule?: (cb: () => void) => { cancel: () => void }
  /** Injectable for tests; defaults to `setTimeout`. */
  timer?: (cb: () => void, ms: number) => { cancel: () => void }
  /** Injectable for tests; defaults to `performance.now`. */
  now?: () => number
}

interface PtyEntry {
  /** Unsent chunks, in arrival order; null when nothing waits. */
  chunks: string[] | null
  /** The pending flush; null when nothing is scheduled. */
  pending: { cancel: () => void } | null
  /** When this pty last flushed. */
  lastFlush: number
}

/**
 * Coalesces pty output into at most one broadcast per pty per `PTY_FLUSH_WINDOW_MS`.
 *
 * `node-pty` emits many small chunks for a single TUI repaint (the chunking is an artifact of its
 * read buffer size); sending each one as a `broadcast()` is one `webContents.send` per open window,
 * per chunk.
 *
 * A pty quiet for a window flushes on the next `setImmediate`, so an isolated chunk (a key echo)
 * is not delayed. A pty that flushed within the window has its next flush held to the window's
 * end. Chunks are joined in arrival order, so nothing is reordered or dropped.
 */
export class PtyDataCoalescer {
  private readonly entries = new Map<string, PtyEntry>()
  private readonly onFlush: (id: string, data: string) => void
  private readonly observers: Array<(id: string, data: string) => void> = []
  private readonly schedule: (cb: () => void) => { cancel: () => void }
  private readonly timer: (cb: () => void, ms: number) => { cancel: () => void }
  private readonly now: () => number

  constructor(options: PtyDataCoalescerOptions) {
    this.onFlush = options.onFlush
    this.schedule = options.schedule ?? ((cb) => {
      const handle = setImmediate(cb)
      return { cancel: () => { clearImmediate(handle) } }
    })
    this.timer = options.timer ?? ((cb, ms) => {
      const handle = setTimeout(cb, ms)
      return { cancel: () => { clearTimeout(handle) } }
    })
    this.now = options.now ?? (() => performance.now())
  }

  /** Call on every pty data chunk. */
  push(id: string, chunk: string): void {
    let entry = this.entries.get(id)
    if (!entry) {
      entry = { chunks: null, pending: null, lastFlush: -Infinity }
      this.entries.set(id, entry)
    }
    if (entry.chunks) {
      entry.chunks.push(chunk)
      return
    }
    entry.chunks = [chunk]
    const wait = PTY_FLUSH_WINDOW_MS - (this.now() - entry.lastFlush)
    const run = (): void => this.flush(id)
    entry.pending = wait > 0 ? this.timer(run, wait) : this.schedule(run)
  }

  /** Also told what each flush sent, after it was sent (flow control counts it). */
  onFlushed(listener: (id: string, data: string) => void): void { this.observers.push(listener) }

  private flush(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.pending = null
    const at = this.now()
    entry.lastFlush = at
    const chunks = entry.chunks
    entry.chunks = null
    if (this.entries.size > 64) {
      for (const [k, e] of this.entries) if (e.chunks === null && at - e.lastFlush >= PTY_FLUSH_WINDOW_MS) this.entries.delete(k)
    }
    if (chunks === null || chunks.length === 0) return
    let data = chunks.length === 1 ? (chunks[0] ?? '') : chunks.join('')
    if (data.length > FLUSH_CAP) {
      // A flood is sent a slice per tick, so one pty cannot hold main for a whole multi-megabyte send.
      const cut = isHighSurrogate(data.charCodeAt(FLUSH_CAP - 1)) ? FLUSH_CAP - 1 : FLUSH_CAP
      const kept = this.entries.get(id) ?? entry
      this.entries.set(id, kept)
      kept.chunks = [data.slice(cut)]
      kept.pending = this.schedule(() => this.flush(id))
      data = data.slice(0, cut)
    }
    this.onFlush(id, data)
    for (const o of this.observers) o(id, data)
  }

  /** Cancels every pending flush without sending it — for a clean quit. Buffered-but-unsent bytes
   *  are dropped, which is safe here: the pty they belong to is going away with the process. */
  dispose(): void {
    for (const e of this.entries.values()) e.pending?.cancel()
    this.entries.clear()
  }
}
