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
  | { t: 'screens'; screens: PublishedScreen[] }
  | { t: 'snapshot'; req: number; snap: PtySnapshot | null }

/** The part of a `worker_threads` Worker the client uses, so a test can stand one in. */
export interface ScreenWorkerPort {
  postMessage(message: ToScreenWorker): void
  on(event: 'message', listener: (message: FromScreenWorker) => void): unknown
  on(event: 'error', listener: (error: unknown) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  terminate(): unknown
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
  private pending = new Map<string, string[]>()
  private flushQueued = false
  /** The worker's last published screens. Invalidated by a newer publish for the id, or by `dispose`. */
  private published = new Map<string, { text: string; typed: string | null }>()
  /** Every pty written to or sized since its last dispose, with its size; a publish for any other id is stale. */
  private known = new Map<string, { cols: number; rows: number } | null>()
  private waiting = new Map<number, WaitingSnapshot>()
  private nextReq = 1

  constructor(private readonly worker: ScreenWorkerPort, private readonly onFail: ScreenFallback) {
    worker.on('message', (m) => { this.receive(m) })
    worker.on('error', (e) => { this.fail(errorMessage(e)) })
    worker.on('exit', (code) => { this.fail(`exit ${String(code)}`) })
  }

  write(id: string, data: string): void {
    if (!this.known.has(id)) this.known.set(id, null)
    const parts = this.pending.get(id)
    if (parts === undefined) this.pending.set(id, [data])
    else parts.push(data)
    if (this.flushQueued) return
    this.flushQueued = true
    setImmediate(() => { this.flush() })
  }

  resize(id: string, cols: number, rows: number): void {
    this.flush()
    this.known.set(id, { cols, rows })
    this.post({ t: 'resize', id, cols, rows })
  }

  dispose(id: string): void {
    this.flush()
    this.known.delete(id)
    this.published.delete(id)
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
    return this.published.get(id)?.text ?? ''
  }

  typedInput(id: string): string | null {
    return this.published.get(id)?.typed ?? null
  }

  private flush(): void {
    this.flushQueued = false
    if (this.pending.size === 0 || this.failed) return
    const batch: [string, string][] = [...this.pending].map(([id, parts]) => [id, parts.join('')])
    this.pending.clear()
    this.post({ t: 'write', batch })
  }

  private post(message: ToScreenWorker): void {
    if (this.failed) return
    if (!this.ready) this.journal.push(message)
    this.worker.postMessage(message)
  }

  private receive(m: FromScreenWorker): void {
    if (m.t === 'ready') {
      this.ready = true
      this.journal = []
    } else if (m.t === 'screens') {
      for (const s of m.screens) if (this.known.has(s.id)) this.published.set(s.id, { text: s.text, typed: s.typed })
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
      ? [...this.known].flatMap(([id, size]) => (size === null ? [] : [{ t: 'resize' as const, id, ...size }]))
      : this.journal
    this.journal = []
    const waiting = [...this.waiting.values()]
    this.waiting.clear()
    this.worker.terminate()
    this.onFail(replay, waiting)
  }
}
