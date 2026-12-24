import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { copyFile, mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createInstallerShelf, installerVersion } from '../../src/main/update/downloadedInstallers'
import { parseMountedImages, type MountedImage } from '../../src/main/update/mountedImages'
import { UpdateService, type PreviousInstall, type UpdateBackend, type UpdateSettings } from '../../src/main/update/updateService'

/** Old installers in a temp folder standing in for Downloads: which go, and which are never touched. */
const APIARY = '0081;6b29f643;Apiary;'
const BROWSER = '0083;6b29f643;Safari;6F1B0C1E-0000-4000-8000-000000000000'
let root: string
let downloads: string
/** Each file's quarantine value, by name. */
let quarantine: Record<string, string>
/** What `hdiutil` has mounted, and the mounts that are in use. */
let mounted: MountedImage[]
let inUse: string[]

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'apiary-cleanup-'))
  downloads = join(root, 'Downloads')
  await mkdir(downloads)
  quarantine = {}
  mounted = []
  inUse = []
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

const dmg = (version: string): string => `Apiary-${version}-arm64.dmg`
async function put(name: string, agent: string | null = APIARY): Promise<string> {
  await writeFile(join(downloads, name), name)
  if (agent !== null) quarantine[name] = agent
  return join(downloads, name)
}
const left = async (): Promise<string[]> => (await readdir(downloads)).sort()

function shelf(platform: NodeJS.Platform = 'darwin') {
  return createInstallerShelf({
    platform, dir: downloads, recordFile: join(root, 'downloaded-installers.json'),
    quarantineOf: async (path) => {
      const value = quarantine[basename(path)]
      if (value === undefined) throw new Error('No such xattr')
      return `${value}\n`
    },
    images: platform !== 'darwin' ? null : {
      list: async () => mounted,
      detach: async (mount) => {
        if (inUse.includes(mount)) throw new Error('Resource busy')
        mounted = mounted.filter((m) => m.mount !== mount)
      },
    },
  })
}

function service(running: string, over: { feed?: () => string; previous?: PreviousInstall; settings?: Partial<UpdateSettings> } = {}) {
  const settings: UpdateSettings = { automaticChecks: false, checkIntervalHours: 6, autoDownload: false, allowPrerelease: false, skippedVersion: null, ...over.settings }
  const feed = over.feed ?? (() => running)
  const backend = {
    check: async () => ({ version: feed(), releaseNotes: null, releaseUrl: null }),
    downloadInstaller: async () => put(dmg(feed())),
    openInstaller: async () => ({ ok: 'opened' as const }),
    takePreviousInstall: async () => over.previous ?? null,
  } as unknown as UpdateBackend
  return new UpdateService({
    currentVersion: running, markUpdateRestart: () => {}, backend, installers: shelf(), onStatus: () => {},
    capabilityInput: { platform: 'darwin', packaged: true, appImagePath: undefined, macSigned: false },
    settings: () => settings, saveSettings: (patch) => { Object.assign(settings, patch) },
  })
}

describe('at start', () => {
  it('deletes what earlier versions left: nothing not newer than this Apiary, and only the newest of the rest', async () => {
    for (const v of ['1.118.6', '1.120.0', '1.121.0', '1.122.0']) await put(dmg(v))
    await service('1.120.0').restorePreviousInstall()
    expect(await left()).toEqual([dmg('1.122.0')])
  })

  it('keeps the installer a failed install waits to retry, even with a newer one there', async () => {
    const kept = await put(dmg('1.121.0'))
    await put(dmg('1.122.0'))
    await put(dmg('1.118.6'))
    const s = service('1.120.0', { previous: { version: '1.121.0', ok: false, message: 'no', path: kept } })
    await s.restorePreviousInstall()
    expect(await left()).toEqual([dmg('1.121.0'), dmg('1.122.0')])
    expect(s.current()).toMatchObject({ phase: 'downloaded', downloadedPath: kept })
  })

  it('a failed install of the version now running is old news: no banner, and its file goes', async () => {
    const path = await put(dmg('1.120.0'))
    const s = service('1.120.0', { previous: { version: '1.120.0', ok: false, message: 'no', path } })
    await s.restorePreviousInstall()
    expect(s.current().phase).toBe('idle')
    expect(await left()).toEqual([])
  })

  it('never deletes what Apiary did not download: a browser download, another name, a link, a folder', async () => {
    await put(dmg('1.118.6'), BROWSER)
    await put(dmg('1.118.5'), null)
    await put('Apiary-1.118.6-arm64 (1).dmg')
    await put('Apiary-1.118.6-arm64-mac.zip')
    await put('Slate-0.9.0-arm64.dmg')
    await writeFile(join(root, 'elsewhere.dmg'), 'x')
    await symlink(join(root, 'elsewhere.dmg'), join(downloads, dmg('1.117.0')))
    quarantine[dmg('1.117.0')] = APIARY
    await mkdir(join(downloads, dmg('1.116.0')))
    quarantine[dmg('1.116.0')] = APIARY
    const before = await left()
    await service('1.120.0').restorePreviousInstall()
    expect(await left()).toEqual(before)
    expect(await readdir(root)).toContain('elsewhere.dmg')
  })
})

describe('disk images left mounted', () => {
  const open = (version: string, dir = downloads): string => {
    const mount = `/Volumes/Apiary ${version}-arm64`
    mounted.push({ image: join(dir, dmg(version)), mount })
    return mount
  }
  const mounts = (): string[] => mounted.map((m) => m.mount)

  it('at start unmounts those of versions not newer than this one, their files there or long deleted', async () => {
    await put(dmg('1.120.0'))
    open('1.120.0')
    open('1.118.0')
    const newer = open('1.121.0')
    await put(dmg('1.121.0'))
    await service('1.120.0').restorePreviousInstall()
    expect(mounts()).toEqual([newer])
    expect(await left()).toEqual([dmg('1.121.0')])
  })

  it('leaves the person\'s own images, another folder\'s, the install helper\'s, and one in use', async () => {
    await put(dmg('1.117.0'), BROWSER)
    open('1.117.0')
    open('1.116.0', root)
    mounted.push({ image: join(downloads, 'Slate-0.9.0-arm64.dmg'), mount: '/Volumes/Slate 0.9.0-arm64' })
    mounted.push({ image: join(downloads, dmg('1.119.0')), mount: '/private/tmp/tmp.x1' })
    inUse = [open('1.115.0')]
    const before = mounts()
    await service('1.120.0').restorePreviousInstall()
    expect(mounts()).toEqual(before)
  })

  it('reads them from what hdiutil prints', () => {
    const info = [
      'framework       : 710.60.3', 'driver          : 710.60.3', '================================================',
      'image-path      : /Users/dev/Downloads/Apiary-1.125.9-arm64.dmg', 'image-alias     : /Users/dev/Downloads/Apiary-1.125.9-arm64.dmg',
      'shadow-path     : <none>', 'mounting mode   : -r-------- ', 'process ID      : 70020',
      '/dev/disk4\tGUID_partition_scheme\t', '/dev/disk4s1\t48465300-0000-11AA-AA11-00306543ECAC\t/Volumes/Apiary 1.125.9-arm64',
      '================================================', 'image-path      : /Users/dev/other.dmg', '/dev/disk5\tGUID_partition_scheme\t', '',
    ].join('\n')
    expect(parseMountedImages(info)).toEqual([{ image: '/Users/dev/Downloads/Apiary-1.125.9-arm64.dmg', mount: '/Volumes/Apiary 1.125.9-arm64' }])
    expect(parseMountedImages('framework       : 710.60.3\ndriver          : 710.60.3\n')).toEqual([])
  })
})

describe('while running', () => {
  it('a newer release deletes the file downloaded for the older one, and Install never takes that file', async () => {
    let newest = '1.121.0'
    const s = service('1.120.0', { feed: () => newest })
    await s.check({ manual: true })
    await s.download()
    expect(await left()).toEqual([dmg('1.121.0')])
    newest = '1.122.0'
    await s.check({ manual: false })
    expect(s.current()).toMatchObject({ phase: 'available', availableVersion: '1.122.0', downloadedPath: null })
    await vi.waitFor(async () => { expect(await left()).toEqual([]) })
  })

  it('a check that finds the same release keeps its file ready and does not download it again', async () => {
    const s = service('1.120.0', { feed: () => '1.121.0', settings: { autoDownload: true } })
    await s.check({ manual: false })
    await rm(join(downloads, dmg('1.121.0')))
    await s.check({ manual: false })
    expect(s.current()).toMatchObject({ phase: 'downloaded', downloadedPath: join(downloads, dmg('1.121.0')) })
    expect(await left()).toEqual([])
  })

  it('skipping a version deletes its file and no other', async () => {
    await put(dmg('1.121.0'))
    await put(dmg('1.119.0'))
    const s = service('1.120.0', { feed: () => '1.121.0' })
    await s.check({ manual: true })
    await vi.waitFor(async () => { expect(await left()).toEqual([dmg('1.121.0')]) })
    await put(dmg('1.119.0'))
    s.skip()
    await vi.waitFor(async () => { expect(await left()).toEqual([dmg('1.119.0')]) })
  })
})

describe('on Linux, where a file carries no mark, a record of the very file is the proof', () => {
  const deb = 'apiary_1.119.0_amd64.deb'

  it('lists and deletes a recorded download, and keeps one with no record', async () => {
    const mine = await put(deb)
    const theirs = await put('apiary_1.118.0_amd64.deb')
    await shelf('linux').record(mine)
    expect(await shelf('linux').list()).toEqual([{ path: mine, version: '1.119.0' }])
    expect(await shelf('linux').remove(theirs)).toBe(false)
    expect(await shelf('linux').remove(mine)).toBe(true)
    expect(await left()).toEqual(['apiary_1.118.0_amd64.deb'])
  })

  it('a file the person put in its place later is not the recorded one', async () => {
    const path = await put(deb)
    await shelf('linux').record(path)
    await copyFile(path, `${path}.new`)
    await rm(path)
    await copyFile(`${path}.new`, path)
    await utimes(path, 1, 1)
    expect(await shelf('linux').list()).toEqual([])
  })
})

it('reads the version only from the exact names a release uses', () => {
  expect(installerVersion('Apiary-1.120.0-arm64.dmg', 'darwin')).toBe('1.120.0')
  expect(installerVersion('Apiary-1.120.0.dmg', 'darwin')).toBe('1.120.0')
  expect(installerVersion('Apiary-1.120.0-beta.1-arm64.dmg', 'darwin')).toBe('1.120.0-beta.1')
  expect(installerVersion('apiary_1.120.0_amd64.deb', 'linux')).toBe('1.120.0')
  for (const name of ['Apiary.dmg', 'Apiary-1.120.0-arm64.dmg.crdownload', 'My Apiary-1.120.0-arm64.dmg', 'apiary_1.120.0_amd64.deb']) {
    expect(installerVersion(name, 'darwin')).toBeNull()
  }
})
