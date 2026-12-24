import type { ExecFn } from '../exec/run'

/** A disk image macOS has open: the .dmg it came from (which may be deleted since) and where it is mounted. */
export interface MountedImage { image: string; mount: string }

/**
 * The images in `hdiutil info`'s output: a block per image between lines of `=`, with an
 * `image-path` line and, for each mounted volume, a tab-separated `device, type, mount point` line.
 */
export function parseMountedImages(info: string): MountedImage[] {
  return info.split(/^=+$/m).flatMap((block) => {
    const image = /^image-path\s*: (.+)$/m.exec(block)?.[1]
    if (image === undefined) return []
    return [...block.matchAll(/^\/dev\/\S+\t[^\t\n]*\t(\/.+)$/gm)].map((m) => ({ image, mount: m[1] ?? '' }))
  })
}

export interface MountedImages {
  list: () => Promise<MountedImage[]>
  /** Never forced: a volume in use (an app running from it, a copy under way) stays, and this throws. */
  detach: (mount: string) => Promise<void>
}

export function macMountedImages(exec: ExecFn): MountedImages {
  return {
    list: async () => parseMountedImages(await exec('hdiutil', ['info'], '/')),
    detach: async (mount) => { await exec('hdiutil', ['detach', mount, '-quiet'], '/') },
  }
}
