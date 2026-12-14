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
      let rowIndex = -1
      let text = ''
      for (let k = 0; k < n; k++) {
        const at = position + k
        const i = Math.floor(at / (width + 1))
        if (i !== rowIndex) { rowIndex = i; text = row(i) }
        buffer[k] = text.charCodeAt(at % (width + 1))
      }
      source.readBytes += n
      source.lowest = Math.min(source.lowest, position)
      return Promise.resolve(n)
    },
  }
  return source
}

const render = (line: string): string | null => line

function bufferSource(text: string): ByteSource {
  const bytes = Buffer.from(text, 'utf8')
  return {
    size: bytes.length,
    read(buffer: Buffer, position: number): Promise<number> { return Promise.resolve(bytes.copy(buffer, 0, position)) },
  }
}

/** The short lines the tail returns, by their text's first character, with the row each sits on. */
const shortLines = (tail: { lines: { index: number; text: string }[] }): string[] =>
  tail.lines.filter((l) => l.text.length < 1000).map((l) => `${String(l.index)}:${l.text}`)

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
    expect(tail.lines.filter((l) => l.text.length !== 99)).toEqual([])
    expect(source.readBytes).toBeGreaterThan(MB)
  })

  it('keeps the line before a line too long to read, wherever the steps cut them', async () => {
    for (const before of [10, 400_000, 700_000, 950_000]) {
      const text = `a\n${'c'.repeat(before)}\n${'x'.repeat(2_500_000)}\nb\n`
      const tail = await readTranscriptTail(bufferSource(text), 10_000_000, render)
      expect(tail.lines.map((l) => l.index)).toEqual([0, 1, 3])
      expect(tail.lines[1]?.text).toBe('c'.repeat(before))
    }
  })

  it('skips a line by its characters, as the renderer does, not by its bytes', async () => {
    const wide = '日'.repeat(500_000)
    const tail = await readTranscriptTail(bufferSource(`a\n${wide}\nb\n`), 10_000_000, render)
    expect(shortLines(tail)).toEqual(['0:a', '2:b'])
    expect(tail.lines.map((l) => l.index)).toEqual([0, 1, 2])
  })

  it('indexes the rows from the start of the held region', async () => {
    const source = countingSource(10, 20)
    const tail = await readTranscriptTail(source, 1_000_000, render)
    expect(tail.startOffset).toBe(0)
    expect(tail.lines.map((l) => l.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(await countNewlines(source, 21 * 4)).toBe(4)
  })
})
