import { watch, type FSWatcher } from 'chokidar'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'

/** A `chokidar.watch`-shaped factory, injectable so tests never touch the real filesystem
 *  watcher. */
export type WatchFn = (
  dir: string,
  opts: { depth: number; ignoreInitial: boolean; ignored: (path: string, stats?: { isFile(): boolean }) => boolean },
) => Pick<FSWatcher, 'on' | 'close' | 'getWatched'>

export interface SessionWatcherOptions {
  /** `~/.claude/projects`, or a fixture root in tests. */
  dir: string
  /** Called once per debounce window with every path that changed during it (scoped,
   *  not a signal to rescan everything). */
  onChange: (paths: string[]) => void
  /** How long to wait after the last change before calling `onChange` — Claude writes to a
   *  transcript often, so this coalesces a burst into one call. */
  debounceMs?: number
  /** The longest a continuously changing file waits before `onChange` fires. */
  maxWaitMs?: number
  /** Defaults to the real `chokidar.watch`; overridden in tests. */
  watch?: WatchFn
}

/**
 * Watches `~/.claude/projects` for transcript changes and debounces them into scoped refresh
 * requests. The debounce/coalescing behaviour can be driven directly in a unit test via the
 * injectable `watch`.
 *
 * Built in the container (so construction opens nothing) and started by `start()` from `index.ts`,
 * which is what puts a file handle and a timer behind it.
 *
 * `depth: 1` and the `ignored` filter exist because the scanner only ever reads
 * `<projects>/<slug>/*.jsonl`: a slug directory is depth 1, and anything else changing under it
 * (depth 2, or a non-`.jsonl` file) is not worth a rescan.
 */
export class SessionWatcher {
  private watcher: Pick<FSWatcher, 'on' | 'close' | 'getWatched'> | null = null
  private timer: NodeJS.Timeout | null = null
  private pendingPaths = new Set<string>()
  private readonly debounceMs: number
  private readonly maxWaitMs: number
  private firstPendingAt = 0
  private readonly failedFolders = new Set<string>()

  constructor(private readonly options: SessionWatcherOptions) {
    this.debounceMs = options.debounceMs ?? 1000
    this.maxWaitMs = options.maxWaitMs ?? 3000
  }

  /** Starts watching. A second call does nothing. */
  start(): void {
    if (this.watcher !== null) return
    const watchFn = this.options.watch ?? ((dir, opts) => watch(dir, opts))
    this.watcher = watchFn(this.options.dir, {
      depth: 1,
      ignoreInitial: true,
      ignored: (path: string, stats?: { isFile(): boolean }) =>
        stats?.isFile() === true && !path.endsWith('.jsonl'),
    })
    const onFsChange = (path: string): void => {
      const now = Date.now()
      if (this.pendingPaths.size === 0) this.firstPendingAt = now
      this.pendingPaths.add(path)
      if (this.timer) clearTimeout(this.timer)
      const wait = Math.max(0, Math.min(this.debounceMs, this.firstPendingAt + this.maxWaitMs - now))
      this.timer = setTimeout(() => {
        this.timer = null
        const paths = [...this.pendingPaths]
        this.pendingPaths = new Set()
        this.options.onChange(paths)
      }, wait)
    }
    if (process.platform === 'linux') {
      this.watcher.on('ready', () => {
        log.info('watcher', 'watching folders', { folders: Object.keys(this.watcher?.getWatched() ?? {}).length })
      })
    }
    this.watcher.on('add', onFsChange).on('change', onFsChange).on('unlink', onFsChange)
    // Unheard, an error is an unhandled rejection; a folder can fail again and again.
    this.watcher.on('error', (error) => { this.logFailure(error) })
  }

  private logFailure(error: unknown): void {
    const folder = (error as { path?: string } | null)?.path ?? this.options.dir
    if (this.failedFolders.has(folder)) return
    this.failedFolders.add(folder)
    log.warn('watcher', 'cannot watch a folder', { folder, error: errorMessage(error) })
  }

  dispose(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    void this.watcher?.close()
    this.watcher = null
  }
}
