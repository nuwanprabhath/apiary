/** The diagnostic log's types; see `main/log/logger.ts`. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * The log's vocabulary of scopes. Everything that takes a scope (`Logger.log`, `logWrite`,
 * `fireAndForget`, `launchDetached`, `createExec`) takes a `LogScope`, so a new scope is a compile
 * error until it is added here.
 */
export type LogScope =
  | 'accounts' | 'activity' | 'app' | 'auto-import' | 'chat' | 'claude-usage' | 'continuity' | 'desk' | 'driving' | 'exec' | 'git' | 'gitlab-mr' | 'ipc' | 'keyring' | 'knowledge' | 'layout'
  | 'library' | 'live-sessions' | 'memory' | 'mr-status' | 'navigation' | 'pets' | 'playbooks' | 'privacy' | 'proactive' | 'process' | 'prompt' | 'pty' | 'refresh' | 'remote' | 'rename'
  | 'rescan' | 'residents' | 'resume' | 'schedule' | 'search' | 'session-tracker' | 'settings' | 'shell' | 'slack' | 'status-bar' | 'tabs' | 'theme'
  | 'update' | 'usage' | 'vscode' | 'vscode-detect' | 'watcher' | 'window' | 'worktree-resolve'

/** Heap snapshots saved from Settings → Diagnostics: the folder, and one file per thread (main first). */
export interface HeapSnapshots {
  dir: string
  files: string[]
}

export interface LogStatusPayload {
  enabled: boolean
  dir: string
  files: number
  bytes: number
}

/** One window's own memory, in KB, as its process reports it. */
export interface WindowMemory {
  pid: number
  /** Everything only this process holds; null where the system would not say. */
  privateKb: number | null
  /** V8's heap: what live objects use, and what V8 keeps from the system. The gap is freed but still held. */
  heapUsedKb: number
  heapHeldKb: number
  /** Blink's heap (the page's elements), the same two figures. */
  pageUsedKb: number
  pageHeldKb: number
}
