import { lstat, readdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { log } from '../log/logger'
import { JsonStore } from '../fs/jsonStore'
import type { MountedImages } from './mountedImages'

/** An installer in the download folder that Apiary itself put there. */
export interface DownloadedInstaller { path: string; version: string }

/** The installers Apiary downloaded, and the only way one is deleted outside an install. */
export interface InstallerShelf {
  list: () => Promise<DownloadedInstaller[]>
  /** Deletes the file when it is still one of Apiary's own; whether it did. */
  remove: (path: string) => Promise<boolean>
  /** The mounted disk images of Apiary's own installers, their files deleted or not (a Mac; none elsewhere). */
  mounted: () => Promise<(DownloadedInstaller & { mount: string })[]>
  /** Unmounts one of `mounted`; whether it did (one in use stays). */
  unmount: (mount: string) => Promise<boolean>
  /** Remembers a finished download as Apiary's own. Never throws: an unrecorded file is only kept. */
  record: (path: string) => Promise<void>
}

interface DownloadRecord { path: string; ino: number; size: number; mtimeMs: number }
type RecordFile = { downloads: DownloadRecord[] }

function recordOf(raw: unknown): DownloadRecord | null {
  if (!isRecord(raw)) return null
  const { path, ino, size, mtimeMs } = raw
  if (typeof path !== 'string' || typeof ino !== 'number' || typeof size !== 'number' || typeof mtimeMs !== 'number') return null
  return { path, ino, size, mtimeMs }
}

const recordStore = (file: string): JsonStore<RecordFile> => new JsonStore<RecordFile>({
  file, version: 1,
  parse: (raw) => ({
    downloads: isRecord(raw) && Array.isArray(raw.downloads) ? raw.downloads.map(recordOf).filter((r): r is DownloadRecord => r !== null) : [],
  }),
  fallback: () => ({ downloads: [] }),
})

/** The version in a release's own installer name (`Apiary-X.Y.Z-arm64.dmg`, `apiary_X.Y.Z_amd64.deb`), or null. */
export function installerVersion(name: string, platform: NodeJS.Platform): string | null {
  const shape = platform === 'darwin'
    ? /^Apiary-(\d+\.\d+\.\d+(?:-(?!arm64|x64)[0-9A-Za-z.]+)?)(?:-(?:arm64|x64))?\.dmg$/
    : /^apiary_(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)_(?:amd64|arm64)\.deb$/
  return shape.exec(name)?.[1] ?? null
}

/** Whether a `com.apple.quarantine` value (`0081;6b29f643;Apiary;`) names Apiary as the downloader; a browser's names the browser. */
function quarantinedByApiary(value: string): boolean {
  return value.trim().split(';')[2] === 'Apiary'
}

export interface InstallerShelfOptions {
  platform: NodeJS.Platform
  /** Where installers are downloaded. */
  dir: string
  /** Linux: `downloaded-installers.json` under userData. */
  recordFile: string
  /** macOS: the file's `com.apple.quarantine` value; throws when it has none. */
  quarantineOf: (path: string) => Promise<string>
  /** macOS: what `hdiutil` has mounted; null elsewhere. */
  images: MountedImages | null
}

/**
 * A file counts as Apiary's own only when it is a plain file (never a link or a folder) with a
 * release installer's exact name, and there is proof Apiary downloaded it: on a Mac the quarantine
 * attribute `setQuarantine` wrote, on Linux (which has none) a record of the very file, by inode, size
 * and time. A person's own download of the same installer has neither, and is kept.
 */
export function createInstallerShelf(opts: InstallerShelfOptions): InstallerShelf {
  const store = recordStore(opts.recordFile)

  const ours = async (path: string): Promise<DownloadedInstaller | null> => {
    const version = installerVersion(basename(path), opts.platform)
    if (version === null || dirname(path) !== opts.dir) return null
    const file = await ignoreErrorsAsync(() => lstat(path), 'a file that is gone is not ours to delete')
    if (file?.isFile() !== true) return null
    const proven = opts.platform === 'darwin'
      ? quarantinedByApiary(await ignoreErrorsAsync(() => opts.quarantineOf(path), 'a file with no quarantine was not downloaded by Apiary') ?? '')
      : store.load().downloads.some((r) => r.path === path && r.ino === file.ino && r.size === file.size && r.mtimeMs === file.mtimeMs)
    return proven ? { path, version } : null
  }

  return {
    async list() {
      const names = await ignoreErrorsAsync(() => readdir(opts.dir), 'no download folder, no installers') ?? []
      const found = await Promise.all(names.map((name) => ours(join(opts.dir, name))))
      return found.filter((f): f is DownloadedInstaller => f !== null)
    },

    async remove(path) {
      if (await ours(path) === null) return false
      await rm(path)
      return true
    },

    async mounted() {
      const open = await ignoreErrorsAsync(async () => opts.images?.list(), 'hdiutil did not answer, so nothing is unmounted') ?? []
      const found = await Promise.all(open.map(async ({ image, mount }) => {
        const version = installerVersion(basename(image), opts.platform)
        // The install helper mounts in a folder of its own and unmounts it itself.
        if (version === null || dirname(image) !== opts.dir || !mount.startsWith('/Volumes/')) return null
        const deleted = await ignoreErrorsAsync(() => lstat(image), 'deleted once it was superseded') === undefined
        return deleted || await ours(image) !== null ? { path: image, version, mount } : null
      }))
      return found.filter((f) => f !== null)
    },

    async unmount(mount) {
      return await ignoreErrorsAsync(async () => { await opts.images?.detach(mount); return true }, 'a volume in use stays mounted') ?? false
    },

    async record(path) {
      if (opts.platform === 'darwin') return
      try {
        const { ino, size, mtimeMs } = await lstat(path)
        // The records of files deleted since go with this write.
        const others = await Promise.all(store.load().downloads.filter((r) => r.path !== path).map(async (r) => (await ours(r.path) === null ? null : r)))
        store.save({ downloads: [...others.filter((r) => r !== null), { path, ino, size, mtimeMs }] })
      } catch (e) {
        log.warn('update', 'could not record a download, so it will not be cleaned up', { error: errorMessage(e) })
      }
    },
  }
}
