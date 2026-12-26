import { fireAndForget } from '../log/fireAndForget'

export interface Rescan {
  /** Claude's sessions. */
  refresh: () => Promise<void>
  /** The other providers' new conversations; whether there were any. */
  discover: () => Promise<boolean>
  /** Tells every window. */
  changed: () => void
}

/** Side by side: another provider's program may be slow, or fail. */
export function rescanProviders({ refresh, discover, changed }: Rescan): void {
  fireAndForget(refresh().then(changed), 'auto-import')
  fireAndForget(discover().then((added) => { if (added) changed() }), 'auto-import')
}

/**
 * Starts, stops or re-times the periodic rescan, for sessions that appear without a watched file
 * changing (one started in a terminal outside Apiary). Off by default (null interval): every pass
 * shells out to git once per project directory.
 *
 * Re-armed after each run rather than a `setInterval`, so a slow scan is not stacked behind itself.
 * Returns the setter; `null` stops it.
 */
export function createAutoImport(rescan: () => void): (intervalMinutes: number | null) => void {
  let timer: NodeJS.Timeout | null = null
  return (intervalMinutes) => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (intervalMinutes === null || intervalMinutes <= 0) return
    const scheduleNext = (): void => {
      timer = setTimeout(() => {
        rescan()
        scheduleNext()
      }, intervalMinutes * 60 * 1000)
    }
    scheduleNext()
  }
}
