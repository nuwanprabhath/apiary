import { must } from './support/must'
import { describe, it, expect, beforeEach } from 'vitest'
import {
  UpdateService, FIRST_CHECK_DELAY_MS,
  type UpdateBackend, type UpdateSettings, type UpdateStatus, type FeedResult,
} from '../../src/main/update/updateService'
import type { CapabilityInput } from '../../src/main/update/capability'
import type { OpenInstallerResult } from '../../src/main/update/updateService'
import type { InstallOutcome } from '@shared/domain/update'

/**
 * The updater's behaviour, driven against a stub backend and a clock the test owns.
 *
 * This is where the rules are actually verified: the real thing cannot be exercised without
 * publishing a release, so anything not pinned here is not pinned anywhere.
 */

/** A controllable stand-in for the network and the installer. */
class StubBackend implements UpdateBackend {
  feed: FeedResult | null = { version: '1.9.0', releaseNotes: 'notes', releaseUrl: 'url' }
  checkError: Error | null = null
  downloadError: Error | null = null
  checks = 0
  downloads = 0
  downloadedVersions: string[] = []
  installedVersions: string[] = []
  needsPasswordNow = false
  installs = 0
  opened: string[] = []
  lastAllowPrerelease = false

  async check({ allowPrerelease }: { allowPrerelease: boolean }): Promise<FeedResult | null> {
    this.checks += 1
    this.lastAllowPrerelease = allowPrerelease
    if (this.checkError !== null) throw this.checkError
    return this.feed
  }

  async downloadForInstall(onProgress: (p: number) => void): Promise<void> {
    this.downloads += 1
    this.downloadedVersions.push(this.feed?.version ?? '')
    if (this.downloadError !== null) throw this.downloadError
    onProgress(50)
    onProgress(100)
  }

  /** Each restart, install-and-quit and update-restart mark, in order. */
  readonly quits: string[] = []
  install(): void { this.installs += 1; this.quits.push('install') }

  /** Overridden by the .deb test, since the extension is what decides the instructions. */
  installerPath = '/tmp/Apiary-1.9.0.dmg'

  async downloadInstaller(onProgress: (p: number) => void): Promise<string> {
    this.downloads += 1
    this.downloadedVersions.push(this.feed?.version ?? '')
    if (this.downloadError !== null) throw this.downloadError
    onProgress(100)
    return this.installerPath
  }

  openResult: OpenInstallerResult = { ok: 'opened' }

  async openInstaller(path: string, action: 'open' | 'reveal'): Promise<OpenInstallerResult> {
    this.opened.push(path)
    this.openActions.push(action)
    return this.openResult
  }

  readonly openActions: ('open' | 'reveal')[] = []

  async needsPassword(): Promise<boolean> { return this.needsPasswordNow }
  async stillVerified(): Promise<boolean> { return true }
  async installDownloaded(_path: string, opts: { version: string }): Promise<InstallOutcome> {
    this.installedVersions.push(opts.version)
    return { ok: true }
  }
  restart(): void { this.quits.push('restart') }
  relaunch(): void { /* Not exercised here: tests/unit/installedVersion.test.ts covers it. */ }
  async takePreviousInstall(): Promise<null> { return null }
}

/** A clock the test advances by hand, so schedules are tested without waiting for them. */
class FakeClock {
  private time = 1_000_000
  private queue: { at: number; fn: () => void; id: number }[] = []
  private nextId = 1

  timers = {
    setTimeout: (fn: () => void, ms: number): number => {
      const id = this.nextId++
      this.queue.push({ at: this.time + ms, fn, id })
      return id
    },
    clearTimeout: (handle: NodeJS.Timeout | number): void => {
      this.queue = this.queue.filter((t) => t.id !== handle)
    },
    now: (): number => this.time,
  }

  /** Runs everything due within `ms`, in order, then settles pending promises. */
  async advance(ms: number): Promise<void> {
    this.time += ms
    for (;;) {
      const due = this.queue.filter((t) => t.at <= this.time).sort((a, b) => a.at - b.at)
      if (due.length === 0) break
      const next = due[0]
      this.queue = this.queue.filter((t) => t.id !== must(next).id)
      must(next).fn()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    }
  }

  pending(): number { return this.queue.length }
}

const macUnsigned: CapabilityInput = {
  platform: 'darwin', packaged: true, appImagePath: undefined, macSigned: false,
}
const appImage: CapabilityInput = {
  platform: 'linux', packaged: true, appImagePath: '/tmp/Apiary.AppImage', macSigned: false,
}
/** Linux with no AppImage path: installed from a .deb, which needs root and cannot self-install. */
const debPackage: CapabilityInput = {
  platform: 'linux', packaged: true, appImagePath: undefined, macSigned: false,
}

interface Harness {
  service: UpdateService
  backend: StubBackend
  clock: FakeClock
  settings: UpdateSettings
  statuses: UpdateStatus[]
  saved: Partial<UpdateSettings>[]
}

function harness(
  capabilityInput: CapabilityInput = appImage,
  overrides: Partial<UpdateSettings> = {},
): Harness {
  const backend = new StubBackend()
  const clock = new FakeClock()
  const settings: UpdateSettings = {
    automaticChecks: true,
    checkIntervalHours: 6,
    autoDownload: false,
    allowPrerelease: false,
    skippedVersion: null,
    ...overrides,
  }
  const statuses: UpdateStatus[] = []
  const saved: Partial<UpdateSettings>[] = []
  const service = new UpdateService({
    currentVersion: '1.8.2',
    markUpdateRestart: (from, to) => { backend.quits.push(`mark ${from}->${to}`) },
    capabilityInput,
    backend,
    settings: () => settings,
    saveSettings: (patch) => {
      saved.push(patch)
      Object.assign(settings, patch)
    },
    onStatus: (s) => statuses.push(s),
    timers: clock.timers,
  })
  return { service, backend, clock, settings, statuses, saved }
}

let h: Harness
beforeEach(() => { h = harness() })

describe('checking', () => {
  it('offers an update it finds', async () => {
    const status = await h.service.check({ manual: true })
    expect(status.phase).toBe('available')
    expect(status.availableVersion).toBe('1.9.0')
  })

  it('a manual check that finds nothing says so; a scheduled one stays quiet', async () => {
    h.backend.feed = { version: '1.8.2', releaseNotes: null, releaseUrl: null }
    expect((await h.service.check({ manual: true })).phase).toBe('up-to-date')
    expect((await h.service.check({ manual: false })).phase).toBe('idle')
  })

  it('records when it last checked, even when there was nothing to report', async () => {
    h.backend.feed = null
    const status = await h.service.check({ manual: false })
    expect(status.lastCheckedAt).not.toBeNull()
  })

  it('turns a network failure into a status rather than an exception', async () => {
    h.backend.checkError = new Error('getaddrinfo ENOTFOUND github.com')
    const status = await h.service.check({ manual: true })
    expect(status.phase).toBe('error')
    expect(status.error).toContain('ENOTFOUND')
  })

  it('does not run two checks at once', async () => {
    await Promise.all([h.service.check({ manual: false }), h.service.check({ manual: false })])
    expect(h.backend.checks).toBe(1)
  })

  it('passes the pre-release preference through to the feed', async () => {
    const withBetas = harness(appImage, { allowPrerelease: true })
    await withBetas.service.check({ manual: true })
    expect(withBetas.backend.lastAllowPrerelease).toBe(true)
  })

  it('does nothing at all where there is no update mechanism', async () => {
    const dev = harness({ ...appImage, packaged: false })
    await dev.service.check({ manual: false })
    expect(dev.backend.checks).toBe(0)
  })
})

describe('skipping', () => {
  it('stops offering that version, and remembers it through the settings', async () => {
    await h.service.check({ manual: false })
    h.service.skip()
    expect(h.saved).toEqual([{ skippedVersion: '1.9.0' }])

    const after = await h.service.check({ manual: false })
    expect(after.phase).toBe('idle')
  })

  it('still offers the next release after the one that was skipped', async () => {
    await h.service.check({ manual: false })
    h.service.skip()
    h.backend.feed = { version: '1.9.1', releaseNotes: null, releaseUrl: null }
    expect((await h.service.check({ manual: false })).phase).toBe('available')
  })

  it('a manual check answers honestly about a version that was skipped', async () => {
    // "Check for Updates" saying "up to date" when it is not would be a lie, however politely
    // the version was dismissed earlier.
    await h.service.check({ manual: false })
    h.service.skip()
    expect((await h.service.check({ manual: true })).phase).toBe('available')
  })
})

describe('downloading', () => {
  it('stages an update on a platform that can install itself, and installs on request', async () => {
    await h.service.check({ manual: false })
    const status = await h.service.download()
    expect(status.phase).toBe('ready')
    expect(status.progressPercent).toBe(100)

    h.service.install()
    expect(h.backend.installs).toBe(1)
  })

  it('saves the installer and opens it where the app cannot install itself', async () => {
    const mac = harness(macUnsigned)
    await mac.service.check({ manual: false })
    const status = await mac.service.download()

    expect(status.phase).toBe('downloaded')
    expect(status.downloadedPath).toBe('/tmp/Apiary-1.9.0.dmg')
    expect(mac.backend.opened).toEqual(['/tmp/Apiary-1.9.0.dmg'])
    // And it never tries to install, which is the step that would fail on an unsigned bundle.
    expect(mac.backend.installs).toBe(0)
  })

  it('every restart path marks an update restart before quitting', async () => {
    await h.service.check({ manual: false })
    await h.service.download()
    h.service.install()
    expect(h.backend.quits).toEqual(['mark 1.8.2->1.9.0', 'install'])

    const deb = harness(debPackage)
    await deb.service.check({ manual: false })
    await deb.service.prepareInstall()
    expect(deb.backend.quits).toEqual(['mark 1.8.2->1.9.0', 'restart'])
  })

  it('refuses to install when nothing has been staged', async () => {
    await h.service.check({ manual: false })
    h.service.install()
    expect(h.backend.installs).toBe(0)
  })

  it('goes back to offering the update when the download fails, so it can be retried', async () => {
    await h.service.check({ manual: false })
    h.backend.downloadError = new Error('socket hang up')
    const status = await h.service.download()

    expect(status.phase).toBe('available')
    expect(status.error).toContain('socket hang up')
    expect(status.availableVersion).toBe('1.9.0')

    h.backend.downloadError = null
    expect((await h.service.download()).phase).toBe('ready')
  })

  it('reports progress as it goes', async () => {
    await h.service.check({ manual: false })
    await h.service.download()
    expect(h.statuses.map((s) => s.progressPercent)).toContain(50)
  })

  it('downloads on its own only when that was asked for', async () => {
    await h.service.check({ manual: false })
    expect(h.backend.downloads).toBe(0)

    const eager = harness(appImage, { autoDownload: true })
    expect((await eager.service.check({ manual: false })).phase).toBe('ready')
    expect(eager.backend.downloads).toBe(1)
  })
})

describe('the schedule', () => {
  it('waits before the first check rather than competing with startup', async () => {
    h.service.start()
    await h.clock.advance(FIRST_CHECK_DELAY_MS - 1000)
    expect(h.backend.checks).toBe(0)

    await h.clock.advance(2000)
    expect(h.backend.checks).toBe(1)
  })

  it('keeps checking on the interval', async () => {
    h.service.start()
    await h.clock.advance(FIRST_CHECK_DELAY_MS)
    await h.clock.advance(6 * 60 * 60 * 1000)
    expect(h.backend.checks).toBe(2)
  })

  it('does not schedule anything when automatic checks are off', async () => {
    const off = harness(appImage, { automaticChecks: false })
    off.service.start()
    await off.clock.advance(FIRST_CHECK_DELAY_MS * 10)
    expect(off.backend.checks).toBe(0)
  })

  it('takes a settings change immediately, rather than at the next check', async () => {
    const off = harness(appImage, { automaticChecks: false })
    off.service.start()
    off.settings.automaticChecks = true
    off.service.settingsChanged()

    await off.clock.advance(FIRST_CHECK_DELAY_MS)
    expect(off.backend.checks).toBe(1)

    off.settings.automaticChecks = false
    off.service.settingsChanged()
    await off.clock.advance(24 * 60 * 60 * 1000)
    expect(off.backend.checks).toBe(1)
  })

  it('clamps a nonsense interval instead of scheduling a check every few milliseconds', async () => {
    const silly = harness(appImage, { checkIntervalHours: 0 })
    silly.service.start()
    await silly.clock.advance(FIRST_CHECK_DELAY_MS)
    await silly.clock.advance(59 * 60 * 1000)
    expect(silly.backend.checks).toBe(1)
    await silly.clock.advance(2 * 60 * 1000)
    expect(silly.backend.checks).toBe(2)
  })

  /** A scheduled check held open at the feed until `answer` is called. */
  async function checking(): Promise<() => Promise<void>> {
    let resolve: (found: null) => void = () => {}
    const promise = new Promise<null>((done) => { resolve = done })
    h.backend.check = () => { h.backend.checks += 1; return promise }
    h.service.start()
    await h.clock.advance(FIRST_CHECK_DELAY_MS)
    return async () => {
      resolve(null)
      await new Promise((done) => setImmediate(done))
    }
  }

  it('leaves one timer when a setting changes during a check', async () => {
    const answer = await checking()
    h.service.settingsChanged()
    await answer()
    expect(h.clock.pending()).toBe(1)
  })

  it('leaves one timer when the new first check comes due during the old one', async () => {
    const answer = await checking()
    h.service.settingsChanged()
    await h.clock.advance(FIRST_CHECK_DELAY_MS)
    await answer()
    expect(h.clock.pending()).toBe(1)
  })

  it('arms nothing after being stopped during a check', async () => {
    const answer = await checking()
    h.service.stop()
    await answer()
    expect(h.clock.pending()).toBe(0)
  })

  it('stops cleanly, leaving no timer behind', async () => {
    h.service.start()
    h.service.stop()
    await h.clock.advance(FIRST_CHECK_DELAY_MS * 5)
    expect(h.backend.checks).toBe(0)
    expect(h.clock.pending()).toBe(0)
  })

  it('never schedules a check on a platform that could not act on the answer', () => {
    const dev = harness({ ...appImage, packaged: false })
    dev.service.start()
    expect(dev.clock.pending()).toBe(0)
  })
})

describe('dismissing', () => {
  it('clears the notice without recording a skip, so the next check offers it again', async () => {
    await h.service.check({ manual: false })
    h.service.dismiss()
    expect(h.service.current().phase).toBe('idle')
    expect(h.saved).toEqual([])

    expect((await h.service.check({ manual: false })).phase).toBe('available')
  })

  it('leaves a download in progress alone', async () => {
    await h.service.check({ manual: false })
    await h.service.download()
    h.service.dismiss()
    // Still ready to install: dismissing the banner is not cancelling the update.
    expect(h.service.current().phase).toBe('ready')
  })
})

describe('a downloaded .deb, which nothing on the desktop can open', () => {
  it('is revealed rather than handed to the OS, and says how to install it', async () => {
    // `shell.openPath` on a .deb returns success having done nothing on a stock Ubuntu desktop,
    // so the button looked dead and the error fallback could never fire. The answer is to stop
    // trying to open it and tell the user the command instead.
    const deb = harness(debPackage)
    deb.backend.installerPath = '/home/nuwan/Downloads/apiary_1.9.0_amd64.deb'

    await deb.service.check({ manual: true })
    const status = await deb.service.download()

    expect(status.phase).toBe('downloaded')
    expect(deb.backend.openActions).toEqual(['reveal'])
    expect(status.install?.command).toContain('sudo apt install')
    expect(status.install?.hint).not.toContain('Applications')
  })

  it('reveals it again when asked a second time, rather than reverting to opening it', async () => {
    const deb = harness(debPackage)
    deb.backend.installerPath = '/home/nuwan/Downloads/apiary_1.9.0_amd64.deb'
    await deb.service.check({ manual: true })
    await deb.service.download()

    await deb.service.openDownloaded()

    expect(deb.backend.openActions).toEqual(['reveal', 'reveal'])
  })

  it('leaves a mac download being opened, since that one works', async () => {
    const mac = harness(macUnsigned)
    await mac.service.check({ manual: true })
    await mac.service.download()

    expect(mac.backend.openActions).toEqual(['open'])
  })

  it('remembers what happened when the installer was handed over, so the banner can say so', async () => {
    const mac = harness(macUnsigned)
    mac.backend.openResult = { ok: 'revealed' }
    await mac.service.check({ manual: false })
    const status = await mac.service.download()
    expect(status.openResult).toEqual({ ok: 'revealed' })
  })
})

describe('install always takes the newest release', () => {
  const newer: FeedResult = { version: '1.12.0', releaseNotes: 'newer', releaseUrl: 'url2' }

  it('installs the release out now, not the one the last check offered', async () => {
    const d = harness(debPackage)
    await d.service.check({ manual: false })
    expect(d.service.current().availableVersion).toBe('1.9.0')
    d.backend.feed = newer
    await d.service.prepareInstall()
    expect(d.backend.downloadedVersions).toEqual(['1.12.0'])
    expect(d.backend.installedVersions).toEqual(['1.12.0'])
    expect(d.statuses.some((s) => s.availableVersion === '1.12.0')).toBe(true)
  })

  it('stages the newest on a platform that installs itself', async () => {
    await h.service.check({ manual: false })
    h.backend.feed = newer
    const status = await h.service.download()
    expect(h.backend.downloadedVersions).toEqual(['1.12.0'])
    expect(status.availableVersion).toBe('1.12.0')
  })

  it('does not install an installer downloaded for an older release', async () => {
    const d = harness(debPackage)
    await d.service.check({ manual: false })
    await d.service.download()
    expect(d.service.current().downloadedPath).not.toBeNull()
    d.backend.feed = newer
    await d.service.prepareInstall()
    expect(d.backend.downloadedVersions).toEqual(['1.9.0', '1.12.0'])
    expect(d.backend.installedVersions).toEqual(['1.12.0'])
  })

  it('goes on with the offered version when the feed cannot be reached', async () => {
    const d = harness(debPackage)
    await d.service.check({ manual: false })
    d.backend.checkError = new Error('offline')
    await d.service.prepareInstall()
    expect(d.backend.installedVersions).toEqual(['1.9.0'])
  })

  it('asks the feed exactly once more when nothing is newer', async () => {
    const d = harness(debPackage)
    await d.service.check({ manual: false })
    await d.service.prepareInstall()
    expect(d.backend.checks).toBe(2)
    expect(d.backend.installedVersions).toEqual(['1.9.0'])
  })

  it('does not look again for the password step', async () => {
    const d = harness(debPackage)
    d.backend.needsPasswordNow = true
    await d.service.check({ manual: false })
    await d.service.prepareInstall()
    expect(d.service.current().phase).toBe('needs-password')
    const before = d.backend.checks
    d.backend.feed = newer
    await d.service.installAndRestart('pw')
    expect(d.backend.checks).toBe(before)
    expect(d.backend.installedVersions).toEqual(['1.9.0'])
  })
})
