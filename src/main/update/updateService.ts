import { errorMessage } from '@shared/errors'
import {
  decideCapability, installInstructions,
  type CapabilityInput,
} from './capability'
import type { InstallerShelf } from './downloadedInstallers'
import { InstallerCleanup } from './installerCleanup'
import { fireAndForget } from '../log/fireAndForget'
import { InstalledWatch, type UpdateTimers } from './installedWatch'
import { isNewer, shouldOffer } from './versions'
import { log } from '../log/logger'
import {
  PASSWORD_NOT_ACCEPTED,
  type UpdateStatusPayload, type Capability, type InstallInstructions, type OpenInstallerResult,
  type InstallOutcome, type PrepareInstallResult,
} from '@shared/domain/update'

export type { Capability, OpenInstallerResult }

/**
 * The updater's state machine and scheduler. Everything that talks to Electron, the network or the
 * disk is behind `UpdateBackend`, so the rules are testable in plain Node against a stub; the real
 * path can only be exercised by publishing a release.
 */

/** An alias of the wire shape `ApiaryApi.updateStatus` returns. */
export type UpdateStatus = UpdateStatusPayload

export interface FeedResult {
  version: string
  releaseNotes: string | null
  releaseUrl: string | null
}

export interface UpdateBackend {
  /** Asks the release feed what the newest version is. Returns null when the feed has nothing. */
  check(opts: { allowPrerelease: boolean }): Promise<FeedResult | null>
  /** `auto`: downloads and stages the update, so `install` only has to relaunch. */
  downloadForInstall(onProgress: (percent: number) => void): Promise<void>
  /** `auto`: quits and installs. Does not return. */
  install(): void
  /**
   * `assisted`: downloads the installer for this platform, verifies it against the checksum in
   * the release metadata, and returns where it was saved.
   */
  downloadInstaller(onProgress: (percent: number) => void): Promise<string>
  /**
   * `assisted`: hands the downloaded installer to the OS, or just reveals it in the file manager.
   * Which one is not the backend's choice: a `.deb` cannot be opened by anything on a stock
   * Ubuntu desktop, so `installInstructions` decides and this does as it is told.
   */
  openInstaller(path: string, action: InstallInstructions['action']): Promise<OpenInstallerResult>
  /** `assisted`: whether installing the file at `path` needs the user's sudo password. */
  needsPassword(path: string): Promise<boolean>
  /** Whether the file at `path` still hashes to the sha512 it was verified against when downloaded. */
  stillVerified(path: string): Promise<boolean>
  /**
   * `assisted`: installs the verified file (Linux), or has a helper copy it beside the running app,
   * ready to be swapped in once Apiary has quit (macOS). A failure leaves this Apiary as it was.
   */
  installDownloaded(path: string, opts: { password: string | null; version: string }): Promise<InstallOutcome>
  /** Quits; the installed version starts once this process has exited. */
  restart(): void
  /** Quits and starts the copy of Apiary installed on disk, which is newer than this process. */
  relaunch(): void
  /** The outcome the macOS helper left from the last install, read once and deleted. */
  takePreviousInstall(): Promise<PreviousInstall | null>
}

/** What a helper that installed after quit (macOS) left for the next start to read. */
export interface PreviousInstall {
  version: string
  ok: boolean
  message: string
  /** The installer it kept, when it failed and the file is still there. */
  path: string | null
}

export interface UpdateSettings {
  automaticChecks: boolean
  checkIntervalHours: number
  autoDownload: boolean
  allowPrerelease: boolean
  skippedVersion: string | null
}

export interface UpdateServiceOptions {
  currentVersion: string
  capabilityInput: CapabilityInput
  backend: UpdateBackend
  settings: () => UpdateSettings
  /** Persists a settings change the service makes on the user's behalf (skipping a version). */
  saveSettings: (patch: Partial<UpdateSettings>) => void
  onStatus: (status: UpdateStatus) => void
  /** Records that this quit is an update's restart, from one version to another, so the next start carries on interrupted sessions. Called before every restart. */
  markUpdateRestart: (from: string, to: string) => void
  /** The version of Apiary installed on disk, or null when it cannot be told (`installedVersion.ts`). */
  installedVersion?: () => Promise<string | null>
  /** The installers Apiary downloaded, so old ones are deleted; undefined where none are kept. */
  installers?: InstallerShelf
  /** Injected so tests can drive time; defaults to the real timers. */
  timers?: UpdateTimers
}

/** How long after launch the first automatic check happens; not zero, so it does not compete with startup. */
export const FIRST_CHECK_DELAY_MS = 30_000

const CHANGED_SINCE_VERIFIED = 'The downloaded file changed since it was verified, so it was not installed.'

const MIN_INTERVAL_HOURS = 1
const MAX_INTERVAL_HOURS = 24 * 7

export class UpdateService {
  private readonly opts: UpdateServiceOptions
  private readonly timers: UpdateTimers
  private readonly capability: Capability
  private timer: NodeJS.Timeout | number | null = null
  private inFlight = false
  /** Counts `stop()`s, so a check that outlived one does not arm a second timer. */
  private schedule = 0
  private readonly installed: InstalledWatch
  private readonly cleanup: InstallerCleanup
  /** The version `status.downloadedPath` holds; read only while that is set. */
  private downloadedVersion: string | null = null

  private status: UpdateStatus

  constructor(opts: UpdateServiceOptions) {
    this.opts = opts
    this.timers = opts.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => { clearTimeout(handle as NodeJS.Timeout) },
      now: () => Date.now(),
    }
    this.installed = new InstalledWatch({
      currentVersion: opts.currentVersion, read: opts.installedVersion, timers: this.timers, onChange: () => { this.patch({}) },
    })
    this.cleanup = new InstallerCleanup({
      shelf: opts.installers, currentVersion: opts.currentVersion, keep: () => this.status.downloadedPath,
    })
    this.capability = decideCapability(opts.capabilityInput)
    this.status = {
      phase: 'idle',
      capability: this.capability,
      currentVersion: opts.currentVersion,
      availableVersion: null,
      releaseNotes: null,
      releaseUrl: null,
      progressPercent: null,
      downloadedPath: null,
      install: null,
      openResult: null,
      error: null,
      installRequested: false,
      installError: null,
      lastCheckedAt: null,
      skippedVersion: opts.settings().skippedVersion,
      installedVersion: null,
    }
  }

  current(): UpdateStatus {
    return this.status
  }

  /** Starts (or restarts) the automatic schedule to match the current settings. */
  start(): void {
    this.stop()
    this.installed.start()
    if (this.capability.kind === 'unsupported') return
    if (!this.opts.settings().automaticChecks) return
    this.timer = this.timers.setTimeout(() => { void this.runScheduled() }, FIRST_CHECK_DELAY_MS)
  }

  stop(): void {
    this.schedule += 1
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer)
      this.timer = null
    }
    this.installed.stop()
  }

  /** Reads the installed version and says so when it is newer than the running one. Never throws. */
  async checkInstalled(): Promise<void> { await this.installed.check() }

  /** The newest version there is no need to download: the installed one when it is newer than the running one. */
  private newestHere(): string { return this.installed.newer ?? this.opts.currentVersion }

  /** A download or an install is under way, which nothing else may start over. */
  private busy(): boolean {
    const { phase } = this.status
    return phase === 'downloading' || phase === 'installing' || phase === 'restarting'
  }

  /** A window gained focus: looks again, at most once a minute. */
  windowFocused(): void { this.installed.windowFocused() }

  private shownInstalled(): string | null {
    const installed = this.installed.undismissed
    if (installed === null) return null
    const { phase, availableVersion } = this.status
    if (phase === 'downloading' || phase === 'installing' || phase === 'restarting' || phase === 'needs-password') return null
    if (availableVersion !== null && isNewer(installed, availableVersion)) return null
    return installed
  }

  /** Re-reads the settings: called when the user changes them, so a change takes effect at once. */
  settingsChanged(): void {
    this.patch({ skippedVersion: this.opts.settings().skippedVersion })
    this.start()
  }

  private intervalMs(): number {
    const hours = this.opts.settings().checkIntervalHours
    const clamped = Math.min(Math.max(hours, MIN_INTERVAL_HOURS), MAX_INTERVAL_HOURS)
    return clamped * 60 * 60 * 1000
  }

  private async runScheduled(): Promise<void> {
    const schedule = this.schedule
    await this.check({ manual: false })
    if (schedule !== this.schedule) return
    // Re-armed from here rather than with an interval, so a slow check cannot stack up behind
    // itself: the next wait starts when this one finishes.
    if (this.opts.settings().automaticChecks && this.capability.kind !== 'unsupported') {
      this.timer = this.timers.setTimeout(() => { void this.runScheduled() }, this.intervalMs())
    }
  }

  /**
   * Asks the feed whether there is anything newer. A manual check reports its outcome either way;
   * an automatic one stays silent unless it has something to offer, and puts its errors in the
   * status rather than interrupting (a laptop waking on captive-portal wifi).
   */
  async check({ manual }: { manual: boolean }): Promise<UpdateStatus> {
    if (this.capability.kind === 'unsupported') {
      if (manual) this.patch({ phase: 'error', error: this.capability.reason })
      return this.status
    }
    // An install lasts as long as the copy: a check then would put the offer back over it.
    if (this.inFlight || this.busy()) return this.status
    this.inFlight = true
    this.patch({ phase: 'checking', error: null })

    try {
      await this.checkInstalled()
      const settings = this.opts.settings()
      const found = await this.opts.backend.check({ allowPrerelease: settings.allowPrerelease })
      const lastCheckedAt = this.timers.now()

      if (found === null || !shouldOffer({
        current: this.newestHere(),
        candidate: found.version,
        // A manual check ignores the skip: "up to date" would be a lie about the skipped version.
        skipped: manual ? null : settings.skippedVersion,
        allowPrerelease: settings.allowPrerelease,
      })) {
        // Asked by hand, the answer is the installed version waiting for a restart, dismissed or not.
        if (manual) this.installed.undismiss()
        this.patch({
          phase: manual && this.installed.newer === null ? 'up-to-date' : 'idle',
          availableVersion: null,
          lastCheckedAt,
        })
        return this.status
      }

      // Nothing is being installed now, even if an install was asked for and cancelled at the password.
      this.offer(found, { lastCheckedAt, installRequested: false })

      if (settings.autoDownload && this.status.downloadedPath === null) await this.download()
      return this.status
    } catch (e) {
      this.patch({
        phase: 'error',
        error: errorMessage(e),
        lastCheckedAt: this.timers.now(),
      })
      return this.status
    } finally {
      this.inFlight = false
    }
  }

  /**
   * Fetches the update. What that means depends on the capability: staged for install on restart,
   * or saved to disk and opened for the user to run.
   */
  async download(): Promise<UpdateStatus> {
    return this.fetch({ forInstall: false })
  }

  /**
   * Looks at the feed again before anything is fetched and moves the offer to a newer release, so
   * Install never takes a version that has been superseded since the last scheduled check. An
   * installer already downloaded for the older one is dropped. A failed look leaves the offer as it is.
   * An offer already installed on disk is withdrawn: only a restart is missing.
   */
  private async moveToNewest(): Promise<void> {
    const offered = this.status.availableVersion
    if (offered === null) return
    await this.checkInstalled()
    await this.offerNewerThan(offered)
    const { availableVersion } = this.status
    const installed = this.installed.newer
    if (installed === null || availableVersion === null || isNewer(installed, availableVersion)) return
    log.info('update', 'the offered version is already installed', { offered: availableVersion, installed })
    this.installed.undismiss()
    this.patch({ phase: 'idle', availableVersion: null, progressPercent: null, downloadedPath: null, install: null, openResult: null, installRequested: false })
    fireAndForget(this.cleanup.installed(installed), 'update')
  }

  /** Puts `found` on offer. An installer downloaded for that very version stays ready; one for an older version is deleted. */
  private offer(found: FeedResult, also: Partial<UpdateStatus>): void {
    const ready = this.status.downloadedPath !== null && this.downloadedVersion === found.version
    this.patch({
      phase: ready ? 'downloaded' : 'available',
      availableVersion: found.version,
      releaseNotes: found.releaseNotes,
      releaseUrl: found.releaseUrl,
      ...(ready ? {} : { downloadedPath: null, install: null, openResult: null, installError: null }),
      ...also,
    })
    fireAndForget(this.cleanup.supersededBy(found.version), 'update')
  }

  private async offerNewerThan(offered: string): Promise<void> {
    try {
      const settings = this.opts.settings()
      const found = await this.opts.backend.check({ allowPrerelease: settings.allowPrerelease })
      if (found === null || !isNewer(offered, found.version) || !shouldOffer({
        current: this.newestHere(),
        candidate: found.version,
        skipped: settings.skippedVersion,
        allowPrerelease: settings.allowPrerelease,
      })) return
      log.info('update', 'a newer release is out than the one offered', { offered, newest: found.version })
      this.offer(found, this.status.phase === 'downloading' ? { phase: 'downloading' } : {})
    } catch (e) {
      log.warn('update', 'could not look for a newer release before installing', { error: errorMessage(e) })
    }
  }

  private async fetch({ forInstall, recheck = true }: { forInstall: boolean; recheck?: boolean }): Promise<UpdateStatus> {
    if (this.status.availableVersion === null) return this.status
    if (this.busy()) return this.status
    this.patch({ phase: 'downloading', progressPercent: 0, error: null, installRequested: forInstall, installError: null })
    if (recheck) await this.moveToNewest()
    if (this.status.availableVersion === null) return this.status

    const onProgress = (percent: number): void => {
      this.patch({ progressPercent: Math.max(0, Math.min(100, Math.round(percent))) })
    }

    try {
      if (this.capability.kind === 'auto') {
        await this.opts.backend.downloadForInstall(onProgress)
        this.patch({ phase: 'ready', progressPercent: 100 })
      } else {
        const path = await this.opts.backend.downloadInstaller(onProgress)
        const install = installInstructions(this.opts.capabilityInput, path)
        this.downloadedVersion = this.status.availableVersion
        this.patch({ phase: 'downloaded', progressPercent: 100, downloadedPath: path, install })
        // Install and restart installs the file itself; opening it too would start a second install.
        if (forInstall) return this.status
        const openResult = await this.opts.backend.openInstaller(path, install.action)
        this.patch({ openResult })
      }
    } catch (e) {
      // Back to `available`, not `idle`: the update is still worth offering and the download can be retried.
      this.patch({
        phase: 'available',
        progressPercent: null,
        error: errorMessage(e),
      })
    }
    return this.status
  }

  /** `auto` only: restarts into the staged update. */
  install(): void {
    // The newer files are already on disk, so restarting is all it takes.
    const installed = this.status.installedVersion
    if (installed === null && this.status.phase !== 'ready') return
    this.markRestart(installed ?? this.status.availableVersion ?? '')
    if (installed !== null) this.opts.backend.relaunch()
    else this.opts.backend.install()
  }

  private markRestart(to: string): void { this.opts.markUpdateRestart(this.opts.currentVersion, to) }

  /** `assisted` only: opens (or reveals) the installer again, for anyone who closed it. */
  async openDownloaded(): Promise<OpenInstallerResult> {
    const path = this.status.downloadedPath
    if (path === null) return { ok: 'failed', reason: 'Nothing has been downloaded yet.' }
    const openResult = await this.opts.backend.openInstaller(path, this.status.install?.action ?? 'open')
    this.patch({ openResult })
    return openResult
  }

  /**
   * Install and restart, first half (`assisted` only): downloads and verifies the installer unless
   * one is already on disk, then asks whether sudo needs a password. If it does, the status waits in
   * `needs-password` for `installAndRestart`; if not, this installs and restarts at once.
   */
  async prepareInstall(): Promise<PrepareInstallResult> {
    const { phase } = this.status
    if (this.capability.kind !== 'assisted' || (phase !== 'available' && phase !== 'downloaded')) {
      return { needsPassword: false }
    }
    const looked = this.status.downloadedPath !== null
    if (looked) await this.moveToNewest()
    if (this.status.availableVersion === null) return { needsPassword: false }
    if (this.status.downloadedPath === null) {
      await this.fetch({ forInstall: true, recheck: !looked })
      if (this.status.phase !== 'downloaded') return { needsPassword: false }
    }
    const path = this.status.downloadedPath
    if (path === null) return { needsPassword: false }
    this.patch({ installRequested: true, installError: null })
    let needsPassword: boolean
    try {
      needsPassword = await this.opts.backend.needsPassword(path)
    } catch (e) {
      this.patch({ phase: 'downloaded', installError: errorMessage(e) })
      return { needsPassword: false }
    }
    if (needsPassword) {
      this.patch({ phase: 'needs-password' })
      return { needsPassword: true }
    }
    await this.runInstall(path, null)
    return { needsPassword: false }
  }

  /** Install and restart, second half: only from `needs-password`, with the password the user typed. */
  async installAndRestart(password: string | null): Promise<InstallOutcome> {
    const path = this.status.downloadedPath
    if (this.status.phase !== 'needs-password' || path === null) {
      return { ok: false, reason: 'install', message: 'There is no verified installer waiting to be installed.' }
    }
    return this.runInstall(path, password)
  }

  private async runInstall(path: string, password: string | null): Promise<InstallOutcome> {
    const version = this.status.availableVersion ?? ''
    this.patch({ phase: 'installing', installError: null })
    let outcome: InstallOutcome
    try {
      outcome = await this.opts.backend.stillVerified(path)
        ? await this.opts.backend.installDownloaded(path, { password, version })
        : { ok: false, reason: 'install', message: CHANGED_SINCE_VERIFIED }
    } catch (e) {
      outcome = { ok: false, reason: 'install', message: errorMessage(e) }
    }
    if (outcome.ok) {
      this.patch({ phase: 'restarting', downloadedPath: null })
      this.markRestart(version)
      this.opts.backend.restart()
    } else if (outcome.reason === 'password') {
      this.patch({ phase: 'needs-password', installError: PASSWORD_NOT_ACCEPTED })
    } else if (outcome.reason === 'password-required') {
      this.patch({ phase: 'needs-password', installError: null })
    } else if (outcome.message === CHANGED_SINCE_VERIFIED) {
      this.patch({ phase: 'available', downloadedPath: null, install: null, installError: outcome.message })
    } else {
      this.patch({ phase: 'downloaded', installError: outcome.message })
    }
    return outcome
  }

  /**
   * Called once at startup: when the macOS helper could not install the last update after quit, the
   * banner says so and offers the installer it kept. A success says nothing; the version is the proof.
   * Then the installers nothing will use any more are deleted.
   */
  async restorePreviousInstall(): Promise<void> {
    const previous = await this.opts.backend.takePreviousInstall()
    if (previous !== null && !previous.ok && isNewer(this.opts.currentVersion, previous.version)) this.offerRetry(previous)
    await this.cleanup.atStart()
  }

  private offerRetry(previous: PreviousInstall): void {
    this.downloadedVersion = previous.version
    this.patch({
      phase: 'downloaded',
      availableVersion: previous.version,
      downloadedPath: previous.path,
      install: previous.path === null ? null : installInstructions(this.opts.capabilityInput, previous.path),
      installRequested: true,
      installError: previous.message,
    })
  }

  /** Dismisses this version for good — until a newer one arrives. */
  skip(): void {
    const version = this.status.availableVersion
    if (version === null) return
    this.opts.saveSettings({ skippedVersion: version })
    this.patch({ phase: 'idle', availableVersion: null, skippedVersion: version, downloadedPath: null, install: null, openResult: null, installError: null })
    fireAndForget(this.cleanup.skipped(version), 'update')
  }

  /** Dismisses the notice for now; the next check offers it again. */
  dismiss(): void {
    if (this.status.installedVersion !== null) {
      this.installed.dismiss()
      return
    }
    if (this.status.phase === 'needs-password') {
      this.patch({ phase: 'available', installError: null })
      return
    }
    if (this.status.phase === 'available' || this.status.phase === 'up-to-date'
      || this.status.phase === 'error') {
      this.patch({ phase: 'idle', error: null })
    }
  }

  private patch(next: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...next }
    this.status.installedVersion = this.shownInstalled()
    this.opts.onStatus(this.status)
  }
}
