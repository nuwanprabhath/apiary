import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { InstallerShelf } from './downloadedInstallers'
import { isNewer } from './versions'

/**
 * Which downloaded installers, and the disk images of them left mounted, are no use any more. The one on offer, or waiting for a retry after a
 * failed install (`keep`), is never deleted. Nothing here throws: a file that stays costs only space.
 */
export class InstallerCleanup {
  constructor(private readonly opts: { shelf: InstallerShelf | undefined; currentVersion: string; keep: () => string | null }) {}

  /** The offer moved to `version`, so nothing older will be installed. */
  supersededBy(version: string): Promise<void> { return this.drop((v) => isNewer(v, version)) }

  /** `version` is on disk already. */
  installed(version: string): Promise<void> { return this.drop((v) => !isNewer(version, v)) }

  skipped(version: string): Promise<void> { return this.drop((v) => v === version) }

  /** What earlier runs and versions left: all that is not newer than this Apiary, and all but the newest of the rest. */
  atStart(): Promise<void> {
    const { currentVersion } = this.opts
    return this.drop((v, all) => !isNewer(currentVersion, v) || all.some((other) => isNewer(v, other)))
  }

  private async drop(unwanted: (version: string, all: string[]) => boolean): Promise<void> {
    const { shelf, keep } = this.opts
    if (shelf === undefined) return
    try {
      const files = await shelf.list()
      const all = files.map((f) => f.version)
      const versions: string[] = []
      // Before the files, which prove that an image is Apiary's own.
      for (const { path, version, mount } of await shelf.mounted()) {
        if (!unwanted(version, all) || path === keep()) continue
        if (await shelf.unmount(mount)) log.info('update', 'unmounted an old installer', { version })
      }
      for (const { path, version } of files) {
        if (!unwanted(version, all) || path === keep()) continue
        if (await shelf.remove(path)) versions.push(version)
      }
      if (versions.length > 0) log.info('update', 'deleted old installers', { count: versions.length, versions })
    } catch (e) {
      log.warn('update', 'could not delete old installers', { error: errorMessage(e) })
    }
  }
}
