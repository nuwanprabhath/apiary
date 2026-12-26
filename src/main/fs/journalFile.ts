/**
 * Appending to a line-per-record file Apiary writes (`providers/journal/`). It lives here so every
 * filesystem write stays under `src/main/fs`; a whole rewrite goes through `writePrivateText`.
 */
import { closeSync, fstatSync, ftruncateSync, openSync, readSync, writeSync } from 'node:fs'

const LINE_FEED = 0x0a

/** Cuts a last line a crash left half written, or the next record appended would be lost with it. */
export function cutTornLine(file: string): void {
  const fd = openSync(file, 'r+')
  try {
    const size = fstatSync(fd).size
    const chunk = Buffer.alloc(64 * 1024)
    let end = size
    while (end > 0) {
      const start = Math.max(0, end - chunk.length)
      const got = readSync(fd, chunk, 0, end - start, start)
      const at = chunk.subarray(0, got).lastIndexOf(LINE_FEED)
      if (at !== -1) {
        if (start + at + 1 < size) ftruncateSync(fd, start + at + 1)
        return
      }
      end = start
    }
    ftruncateSync(fd, 0)
  } finally {
    closeSync(fd)
  }
}

/** Appends to an existing file; a missing one throws, so a record is never written without its head. */
export function appendToFile(file: string, text: string): void {
  const fd = openSync(file, 'r+')
  try {
    const bytes = Buffer.from(text, 'utf8')
    const end = fstatSync(fd).size
    let written = 0
    while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written, end + written)
  } finally {
    closeSync(fd)
  }
}
