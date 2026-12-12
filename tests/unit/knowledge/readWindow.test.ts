import { describe, it, expect } from 'vitest'
import { countNewlines, readTranscriptTail, type ByteSource } from '../../../src/main/knowledge/readWindow'

const MB = 1024 * 1024

/** A file of `lines` rows, each `width` bytes plus a newline, that counts the bytes asked of it. */
function countingSource(lines: number, width: number): ByteSource & { readBytes: number; lowest: number } {
  const row = (i: number): string => `${String(i).padStart(8, '0')}${'x'.repeat(width - 8)}\n`
  const size = lines * (width + 1)
  const source = {
    size,
    readBytes: 0,
    lowest: size,
    read(buffer: Buffer, position: number): Promise<number> {
      const n = Math.max(0, Math.min(buffer.length, size - position))
      for (let k = 0; k < n; k++) {
        const at = position + k
        buffer[k] = row(Math.floor(at / (width + 1))).charCodeAt(at % (width + 1))
      }
      source.readBytes += n
      source.lowest = Math.min(source.lowest, position)
      return Promise.resolve(n)
    },
  }
  return source
}

const render = (line: string): string | null => line

describe('readTranscriptTail', () => {
  it('reads the last few megabytes of a 50 MB file, not the file', async () => {
    const source = countingSource(500_000, 99)
    const tail = await readTranscriptTail(source, 5_000, render)
    expect(source.size).toBeGreaterThan(40 * MB)
    expect(source.readBytes).toBeLessThanOrEqual(2 * MB)
    expect(source.lowest).toBeGreaterThan(source.size - 2 * MB)
    expect(tail.lines.at(-1)?.text.startsWith('00499999')).toBe(true)
  })

  it('completes a line that straddles a step boundary', async () => {
    const source = countingSource(30_000, 99)
    const tail = await readTranscriptTail(source, 2.5 * MB, render)
    for (const l of tail.lines) expect(l.text).toHaveLength(99)
    expect(source.readBytes).toBeGreaterThan(MB)
  })

  it('indexes the rows from the start of the held region', async () => {
    const source = countingSource(10, 20)
    const tail = await readTranscriptTail(source, 1_000_000, render)
    expect(tail.startOffset).toBe(0)
    expect(tail.lines.map((l) => l.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(await countNewlines(source, 21 * 4)).toBe(4)
  })
})
