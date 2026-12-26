import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stays } from '../fixtures/stays'
import { macInstallScript } from '../../src/main/update/installCommands'
import { copyWithMacHelper, type CopyOutcome } from '../../src/main/update/macHelper'
import { plistVersion } from '../../src/main/update/installedVersion'
import { peekLastInstall } from '../../src/main/update/platformInstaller'
import { replacedAtStart } from '../../src/main/update/replacedAtStart'

/**
 * The generated macOS install helper, run for real against a dummy `Apiary.app` in a temp folder:
 * hdiutil, ditto, the swap, xattr and the result file, with a `sleep` standing in for the running
 * Apiary. Never touches /Applications or a real app.
 */

/** macOS's own tools, by path: they ship with the OS, not with any package. */
const XATTR = '/usr/bin/xattr'
const HDIUTIL = '/usr/bin/hdiutil'

function bundle(at: string, version: string): void {
  mkdirSync(join(at, 'Contents', 'MacOS'), { recursive: true })
  writeFileSync(join(at, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>
`)
  writeFileSync(join(at, 'Contents', 'MacOS', 'Apiary'), '#!/bin/sh\n', { mode: 0o755 })
}

const versionOf = (app: string): string => /<string>([^<]+)<\/string>/.exec(readFileSync(join(app, 'Contents', 'Info.plist'), 'utf8'))?.[1] ?? ''

const LONG = { timeout: 45_000, interval: 50 }

describe.runIf(process.platform === 'darwin')('the macOS install helper', () => {
  let imageDir: string
  let root: string
  let apps: string
  let app: string
  let dmg: string
  let result: string
  let marker: string
  /** Stands in for the running Apiary. */
  let apiary: ChildProcess

  // Made once: `hdiutil create` alone takes over 10 s on a busy Mac.
  beforeAll(() => {
    imageDir = mkdtempSync(join(tmpdir(), 'apiary-mac-image-'))
    const source = join(imageDir, 'src')
    bundle(join(source, 'Apiary.app'), '1.51.0')
    execFileSync(XATTR, ['-w', 'com.apple.quarantine', '0081;00000000;Apiary;', join(source, 'Apiary.app')])
    execFileSync(HDIUTIL, ['create', '-quiet', '-fs', 'HFS+', '-srcfolder', source, '-volname', 'Apiary', join(imageDir, 'Apiary.dmg')])
  }, 90_000)
  afterAll(() => { rmSync(imageDir, { recursive: true, force: true }) })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'apiary-mac-install-'))
    apps = join(root, 'Applications')
    // The helper's own folder goes here too, so a test can tell its process from any other.
    vi.stubEnv('TMPDIR', root)
    app = join(apps, 'Apiary.app')
    bundle(app, '1.50.0')
    dmg = join(root, 'Downloads', 'Apiary 1.51.0.dmg')
    mkdirSync(join(root, 'Downloads'))
    result = join(root, 'userData', 'update-result.json')
    mkdirSync(join(root, 'userData'))
    marker = join(root, 'relaunched')
    apiary = spawn('/bin/sleep', ['600'], { stdio: 'ignore' })
  })

  afterEach(async () => {
    await quit()
    // The helper still tidies up after the swap a test waited for, and would write into a folder being removed.
    await helperGone()
    vi.unstubAllEnvs()
    chmodSync(apps, 0o755)
    rmSync(root, { recursive: true, force: true })
  })

  const input = () => ({
    pid: apiary.pid ?? 0, dmg, bundle: app, resultFile: result, version: '1.51.0', uid: process.getuid?.() ?? 501,
    relaunch: `touch '${marker}'`,
  })
  const alive = (): boolean => apiary.exitCode === null && apiary.signalCode === null
  async function quit(): Promise<void> {
    if (!alive()) return
    const gone = new Promise((resolve) => apiary.once('exit', resolve))
    apiary.kill('SIGKILL')
    await gone
  }
  const helperGone = (): Promise<void> => vi.waitFor(() => {
    expect(execFileSync('/bin/ps', ['-axo', 'command'], { encoding: 'utf8' })).not.toContain(join(root, 'apiary-install-'))
  }, LONG)
  /** Puts the disk image in Downloads. */
  function image(): void { copyFileSync(join(imageDir, 'Apiary.dmg'), dmg) }
  const staged = (): string[] => readdirSync(apps).filter((n) => n !== 'Apiary.app')
  function ready(outcome: CopyOutcome): () => void {
    if (!outcome.ok) throw new Error(outcome.message)
    return outcome.go
  }
  /** What a failure before the quit must leave: the old app, running, with its .dmg and no next-start result. */
  function expectUntouched(): void {
    expect(alive()).toBe(true)
    expect(versionOf(app)).toBe('1.50.0')
    expect(existsSync(result)).toBe(false)
    expect(existsSync(marker)).toBe(false)
    expect(staged()).toEqual([])
  }

  it('copies while Apiary runs, swaps only once it has quit, clears the quarantine, deletes the .dmg and relaunches', async () => {
    image()
    const go = ready(await copyWithMacHelper(input(), null))
    expect(alive()).toBe(true)
    expect(versionOf(app)).toBe('1.50.0')
    expect(staged()).toHaveLength(1)
    const copy = join(apps, staged()[0] ?? '')
    expect(versionOf(copy)).toBe('1.51.0')
    expect(execFileSync(XATTR, ['-lr', copy], { encoding: 'utf8' })).not.toContain('com.apple.quarantine')
    go()
    await stays(() => versionOf(app) === '1.50.0', 600, 'the old version, while Apiary runs')
    await quit()
    await vi.waitFor(() => { expect(existsSync(marker)).toBe(true) }, LONG)
    expect(versionOf(app)).toBe('1.51.0')
    expect(existsSync(dmg)).toBe(false)
    expect(JSON.parse(readFileSync(result, 'utf8'))).toMatchObject({ version: '1.51.0', ok: true })
    await vi.waitFor(() => { expect(staged()).toEqual([]) }, LONG)
  }, 90_000)

  it('a corrupt .dmg is a failure Apiary hears while it runs; the .dmg is kept for a retry, which can work', async () => {
    writeFileSync(dmg, 'not a disk image')
    expect(await copyWithMacHelper(input(), null)).toEqual({ ok: false, reason: 'install', message: 'The disk image could not be opened.' })
    expectUntouched()
    expect(existsSync(dmg)).toBe(true)
    rmSync(dmg)
    image()
    ready(await copyWithMacHelper(input(), null))
  }, 90_000)

  it('a copy that cannot be written is a failure Apiary hears while it runs', async () => {
    image()
    chmodSync(apps, 0o555)
    const outcome = await copyWithMacHelper(input(), null)
    chmodSync(apps, 0o755)
    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining('could not be copied') as string })
    expectUntouched()
  }, 90_000)

  /** Puts a `ditto` first on the PATH that copies, then does not finish. */
  function slowCopy(): void {
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin', 'ditto'), '#!/bin/sh\n/usr/bin/ditto "$@"\nexec /bin/sleep 300\n', { mode: 0o755 })
    vi.stubEnv('PATH', `${join(root, 'bin')}:${process.env.PATH ?? ''}`)
  }

  it('a copy that takes too long is called off, and what it had copied is removed', async () => {
    image()
    slowCopy()
    const limit = new AbortController()
    const copying = copyWithMacHelper(input(), null, limit.signal)
    await vi.waitFor(() => { expect(staged()).toHaveLength(1) }, LONG)
    limit.abort()
    expect(await copying).toMatchObject({ ok: false, message: expect.stringContaining('took too long') as string })
    await helperGone()
    expectUntouched()
  }, 90_000)

  it('Apiary dying during the copy stops it, and what it had copied is removed', async () => {
    image()
    slowCopy()
    void copyWithMacHelper(input(), null)
    await vi.waitFor(() => { expect(staged()).toHaveLength(1) }, LONG)
    await quit()
    await helperGone()
    expect(versionOf(app)).toBe('1.50.0')
    expect(staged()).toEqual([])
    expect(JSON.parse(readFileSync(result, 'utf8'))).toMatchObject({ ok: false, path: dmg })
  }, 90_000)

  it('Apiary dying without a go installs nothing, removes the copy, opens nothing and says so at the next start', async () => {
    image()
    ready(await copyWithMacHelper(input(), null))
    await quit()
    await vi.waitFor(() => { expect(existsSync(result)).toBe(true) }, LONG)
    expect(JSON.parse(readFileSync(result, 'utf8'))).toMatchObject({ ok: false, path: dmg })
    expect(versionOf(app)).toBe('1.50.0')
    expect(staged()).toEqual([])
    expect(existsSync(marker)).toBe(false)
  }, 90_000)

  it('a copy a killed helper left is removed by the next one', async () => {
    const dead = spawnSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim()
    bundle(join(apps, `.apiary-update-${dead}.app`), '1.49.0')
    writeFileSync(dmg, 'not a disk image')
    await copyWithMacHelper(input(), null)
    expect(staged()).toEqual([])
  }, 90_000)

  it('a swap that fails after the quit puts the old version back, says so and reopens it', async () => {
    image()
    const go = ready(await copyWithMacHelper(input(), null))
    chmodSync(apps, 0o555)
    go()
    await quit()
    await vi.waitFor(() => { expect(existsSync(marker)).toBe(true) }, LONG)
    expect(versionOf(app)).toBe('1.50.0')
    expect(existsSync(dmg)).toBe(true)
    expect(JSON.parse(readFileSync(result, 'utf8'))).toMatchObject({ ok: false, message: 'The installed version could not be moved aside.' })
  }, 90_000)

  it('the old app reopened before the swap waits for it and ends in the new version', async () => {
    image()
    const go = ready(await copyWithMacHelper(input(), null))
    const installed: string[] = []
    const reopened = replacedAtStart({
      currentVersion: '1.50.0', handedOver: false,
      installedVersion: async () => {
        const version = plistVersion(readFileSync(join(app, 'Contents', 'Info.plist'), 'utf8'))
        installed.push(version ?? '')
        return version
      },
      lastInstall: () => peekLastInstall(result),
      pendingRestart: () => ({ to: '1.51.0', at: Date.now() }),
    })
    await vi.waitFor(() => { expect(installed).toContain('1.50.0') }, LONG)
    go()
    await quit()
    expect(await reopened).toBe(true)
    expect(versionOf(app)).toBe('1.51.0')
  }, 90_000)

  it('the script gives up on an Apiary that is already gone', () => {
    const scriptDir = mkdtempSync(join(root, 'helper-'))
    const script = join(scriptDir, 'install.sh')
    const pid = Number(spawnSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim())
    image()
    writeFileSync(script, macInstallScript({ ...input(), pid }), { mode: 0o700 })
    spawnSync('/bin/sh', [script], { stdio: 'ignore', timeout: 60_000 })
    expect(versionOf(app)).toBe('1.50.0')
    expect(staged()).toEqual([])
    expect(existsSync(scriptDir)).toBe(false)
  }, 90_000)
})
