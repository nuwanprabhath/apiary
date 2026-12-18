import { open, stat } from 'node:fs/promises'

/** A file name is at most 255 bytes, so a name split across two chunks fits in this much carried text. */
const IMAGE_NAME_MAX = 255
const PASTED_IMAGE_NAME = new RegExp(String.raw`pasted-images[\\/]+([\w.-]{1,${String(IMAGE_NAME_MAX)}}\.(?:png|jpe?g|gif|webp))`, 'g')
const CARRY_BYTES = 512

/**
 * 1 MiB. A transcript is read this much at a time: reading one whole took main's heap to 2.2 GB
 * on a library with a 926 MB transcript, and macOS kept the freed pages as 1.1 GB of footprint.
 */
const CHUNK_BYTES = 1024 * 1024

/** Reads up to `buffer.length` bytes at `position`; returns how many it read (0 at the end). */
export interface ChunkSource {
  read(buffer: Buffer, position: number): Promise<number>
}

/**
 * Adds every pasted-image name the source mentions to `names`, holding one chunk (plus a short carry
 * for a name cut at its edge) at a time. Names are ASCII, so latin1 decodes each byte as itself.
 */
export async function addImageNames(source: ChunkSource, names: Set<string>, chunkBytes = CHUNK_BYTES): Promise<void> {
  const buffer = Buffer.alloc(chunkBytes)
  let carry = ''
  let position = 0
  for (;;) {
    const read = await source.read(buffer, position)
    if (read === 0) break
    position += read
    const text = carry + buffer.toString('latin1', 0, read)
    for (const m of text.matchAll(PASTED_IMAGE_NAME)) if (m[1] !== undefined) names.add(m[1])
    carry = text.slice(-CARRY_BYTES)
  }
}

/**
 * Image names any of these transcripts last modified at or after `sinceMs` mention; a transcript that
 * cannot be read keeps nothing alive.
 */
export async function imagesNamedIn(files: string[], sinceMs: number, chunkBytes = CHUNK_BYTES): Promise<Set<string>> {
  const names = new Set<string>()
  for (const file of files) {
    try {
      if ((await stat(file)).mtimeMs < sinceMs) continue
      const handle = await open(file, 'r')
      try {
        await addImageNames({ read: async (buffer, position) => (await handle.read(buffer, 0, buffer.length, position)).bytesRead }, names, chunkBytes)
      } finally {
        await handle.close()
      }
    } catch { continue }
  }
  return names
}
