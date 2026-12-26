import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import { isNewer } from './versions'

/** First look at the installed version after launch, then every `INSTALLED_CHECK_INTERVAL_MS`. */
export const INSTALLED_FIRST_CHECK_DELAY_MS = 60_000
export const INSTALLED_CHECK_INTERVAL_MS = 10 * 60_000
/** A window gaining focus checks at most this often. */
export const INSTALLED_FOCUS_THROTTLE_MS = 60_000

/** The clock the updater runs on, injected so tests can drive time. */
export interface UpdateTimers {
  setTimeout: (fn: () => void, ms: number) => NodeJS.Timeout | number
  clearTimeout: (handle: NodeJS.Timeout | number) => void
  now: () => number
}

interface InstalledWatchOptions {
  currentVersion: string
  /** Undefined where nothing on disk can be compared: then the watch never finds anything. */
  read: (() => Promise<string | null>) | undefined
  timers: UpdateTimers
  /** After every read, and when the notice is dismissed. */
  onChange: () => void
}

/** Watches for an Apiary on disk newer than the running one (a package replaced the files under it). */
export class InstalledWatch {
  private timer: NodeJS.Timeout | number | null = null
  private found: string | null = null
  private dismissed: string | null = null
  private logged: string | null = null
  private checkedAt: number | null = null
  /** Counts `stop()`s, so a read that outlived one does not arm a second timer. */
  private schedule = 0

  constructor(private readonly opts: InstalledWatchOptions) {}

  /** The installed version when it is newer than the running one, dismissed or not. */
  get newer(): string | null { return this.found }

  /** `newer`, unless the person dismissed it. */
  get undismissed(): string | null { return this.found === this.dismissed ? null : this.found }

  start(): void {
    if (this.opts.read === undefined) return
    this.timer = this.opts.timers.setTimeout(() => { void this.run() }, INSTALLED_FIRST_CHECK_DELAY_MS)
  }

  stop(): void {
    this.schedule += 1
    if (this.timer !== null) this.opts.timers.clearTimeout(this.timer)
    this.timer = null
  }

  private async run(): Promise<void> {
    const schedule = this.schedule
    await this.check()
    if (schedule !== this.schedule) return
    this.timer = this.opts.timers.setTimeout(() => { void this.run() }, INSTALLED_CHECK_INTERVAL_MS)
  }

  /** Reads the installed version and says so when it is newer than the running one. Never throws. */
  async check(): Promise<void> {
    const { read, timers, currentVersion } = this.opts
    if (read === undefined) return
    this.checkedAt = timers.now()
    let version: string | null
    try {
      version = await read()
    } catch (e) {
      log.warn('update', 'could not read the installed version', { error: errorMessage(e) })
      version = null
    }
    this.found = version !== null && isNewer(currentVersion, version) ? version : null
    if (this.found !== null && this.found !== this.logged) {
      this.logged = this.found
      log.info('update', 'installed version newer than running', { running: currentVersion, installed: this.found })
    }
    this.opts.onChange()
  }

  /** A window gained focus: looks again, at most once a minute. */
  windowFocused(): void {
    if (this.opts.read === undefined) return
    if (this.checkedAt !== null && this.opts.timers.now() - this.checkedAt < INSTALLED_FOCUS_THROTTLE_MS) return
    void this.check()
  }

  /** Hides the notice until a newer version is installed. */
  dismiss(): void {
    this.dismissed = this.found
    this.opts.onChange()
  }

  undismiss(): void { this.dismissed = null }
}
