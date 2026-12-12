import type { PtySnapshot } from '@shared/api'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'

/** What main posts to the screen worker (`screenWorker.ts`), in the order it must be applied. */
export type ToScreenWorker =
  | { t: 'write'; batch: [id: string, data: string][] }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'dispose'; id: string }
  | { t: 'snapshot'; req: number; id: string }

export interface PublishedScreen { id: string; text: string; typed: string | null }

export type FromScreenWorker =
  | { t: 'ready' }
  /** `seen`: how many of main's messages the worker had applied when it took these screens. */
  | { t: 'screens'; seen: number; screens: PublishedScreen[] }
  | { t: 'snapshot'; req: number; snap: PtySnapshot | null }

/** The part of a `worker_threads` Worker the client uses, so a test can stand one in. */
export interface ScreenWorkerPort {
  postMessage(message: ToScreenWorker): void
  on(event: 'message', listener: (message: FromScreenWorker) => void): unknown
  on(event: 'error', listener: (error: unknown) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  terminate(): unknown
  unref(): unknown
}

interface PtyRecord {
  size: { cols: number; rows: number } | null
  unposted: string[]
  published: { text: string; typed: string | null } | null
  since: number
}

export interface WaitingSnapshot { id: string; resolve: (snap: PtySnapshot | null) => void }

/**
 * What the screens fall back to when the worker stops: the messages that rebuild as much as can be
 * rebuilt in-process (everything, if the worker never got going; only the sizes otherwise, since
 * the grids died with it), and the snapshots still waiting for an answer.
 */
export type ScreenFallback = (replay: ToScreenWorker[], waiting: WaitingSnapshot[]) => void

/**
 * Main's side of the screen worker: posts writes, keeps the plain screens the worker publishes so
 * `read` and `typedInput` answer synchronously, and asks for snapshots.
 *
 * Writes are joined per pty and posted once per turn of the event loop: node-pty delivers about
 * 680 bytes per read on macOS, and a message per read would put the cost back on main.
 */
export class ScreenClient {
  private ready = false
  private failed = false
  /** Everything posted before the worker said it was running, to replay in-process if it never does. */
  private journal: ToScreenWorker[] = []
  /**
   * Every pty written to or sized since its last dispose: its size, the chunks not yet posted, and
   * the worker's last published screen (invalidated by a newer publish, or by `dispose`, which drops
   * the record). A publish for an id with no record is stale, and so is one the worker took before
   * it had applied every message posted when the record was made (`since`): a respawn on the same
   * id would otherwise show the old program's screen.
   */
  private ptys = new Map<string, PtyRecord>()
  /** Messages posted to the worker so far. */
  private posted = 0
  private flushQueued = false
  private waiting = new Map<number, WaitingSnapshot>()
  private nextReq = 1

  constructor(private readonly worker: ScreenWorkerPort, private readonly onFail: ScreenFallback) {
    worker.on('message', (m) => { this.receive(m) })
    worker.on('error', (e) => { this.fail(errorMessage(e)) })
    worker.on('exit', (code) => { this.fail(`exit ${String(code)}`) })
    // The screens never keep the process alive on their own. After the listeners: a Worker that
    // gains a `message` listener is held again.
    worker.unref()
  }

  private pty(id: string): PtyRecord {
    let pty = this.ptys.get(id)
    if (pty === undefined) {
      pty = { size: null, unposted: [], published: null, since: this.posted }
      this.ptys.set(id, pty)
    }
    return pty
  }

  write(id: string, data: string): void {
    this.pty(id).unposted.push(data)
    if (this.flushQueued) return
    this.flushQueued = true
    setImmediate(() => { this.flush() })
  }

  resize(id: string, cols: number, rows: number): void {
    this.flush()
    this.pty(id).size = { cols, rows }
    this.post({ t: 'resize', id, cols, rows })
  }

  dispose(id: string): void {
    this.flush()
    this.ptys.delete(id)
    this.post({ t: 'dispose', id })
  }

  async snapshot(id: string): Promise<PtySnapshot | null> {
    this.flush()
    const req = this.nextReq++
    return new Promise((resolve) => {
      this.waiting.set(req, { id, resolve })
      this.post({ t: 'snapshot', req, id })
    })
  }

  read(id: string): string {
    return this.ptys.get(id)?.published?.text ?? ''
  }

  typedInput(id: string): string | null {
    return this.ptys.get(id)?.published?.typed ?? null
  }

  private flush(): void {
    this.flushQueued = false
    if (this.failed) return
    const batch: [string, string][] = []
    for (const [id, pty] of this.ptys) {
      if (pty.unposted.length === 0) continue
      batch.push([id, pty.unposted.join('')])
      pty.unposted = []
    }
    if (batch.length > 0) this.post({ t: 'write', batch })
  }

  private post(message: ToScreenWorker): void {
    if (this.failed) return
    if (!this.ready) this.journal.push(message)
    this.posted += 1
    this.worker.postMessage(message)
  }

  private receive(m: FromScreenWorker): void {
    if (m.t === 'ready') {
      this.ready = true
      this.journal = []
    } else if (m.t === 'screens') {
      for (const s of m.screens) {
        const pty = this.ptys.get(s.id)
        if (pty && m.seen >= pty.since) pty.published = { text: s.text, typed: s.typed }
      }
    } else {
      const waiting = this.waiting.get(m.req)
      this.waiting.delete(m.req)
      waiting?.resolve(m.snap)
    }
  }

  private fail(why: string): void {
    if (this.failed) return
    this.flush()
    this.failed = true
    log.warn('pty', 'screen worker stopped; terminal screens are emulated on the main thread', { why })
    const replay: ToScreenWorker[] = this.ready
      ? [...this.ptys].flatMap(([id, { size }]) => (size === null ? [] : [{ t: 'resize' as const, id, ...size }]))
      : this.journal
    this.journal = []
    const waiting = [...this.waiting.values()]
    this.waiting.clear()
    this.worker.terminate()
    this.onFail(replay, waiting)
  }
}
