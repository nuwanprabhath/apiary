export const CRASH_RELOAD_WINDOW_MS = 60_000

export interface CrashDetails { reason: string; exitCode: number }

export interface CrashSource {
  on(event: 'render-process-gone', listener: (event: unknown, details: CrashDetails) => void): unknown
}

export interface CrashDeps {
  reload(): void
  now(): number
  log(message: string, data: { reason: string; exitCode: number }): void
}

/**
 * Reloads a window whose renderer died, at most once per `CRASH_RELOAD_WINDOW_MS`: a renderer that
 * crashes again straight after a reload would otherwise reload in a loop. A clean exit is not a crash.
 */
export function reloadOnCrash(wc: CrashSource, deps: CrashDeps): void {
  let lastReload: number | null = null
  wc.on('render-process-gone', (_event, details) => {
    const { reason, exitCode } = details
    if (reason === 'clean-exit') return
    const now = deps.now()
    if (lastReload !== null && now - lastReload < CRASH_RELOAD_WINDOW_MS) {
      deps.log('renderer gone again, not reloading', { reason, exitCode })
      return
    }
    lastReload = now
    deps.log('renderer gone, reloading', { reason, exitCode })
    deps.reload()
  })
}
