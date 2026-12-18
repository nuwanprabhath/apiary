import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addImageNames, imagesNamedIn, type ChunkSource } from '../../src/main/media/referencedImages'

function fromText(text: string, onRead?: (length: number) => void): ChunkSource {
  const bytes = Buffer.from(text, 'utf8')
  return {
    read: async (buffer, position) => {
      onRead?.(buffer.length)
      return bytes.copy(buffer, 0, position, Math.min(bytes.length, position + buffer.length))
    },
  }
}

describe('pasted images a transcript mentions', () => {
  it('finds a name wherever a chunk boundary cuts it', async () => {
    const name = '2026-09-01T00-00-00-000Z-abcd1234.png'
    const mention = `{"text":"look at /Users/someone/Library/Application Support/apiary/pasted-images/${name} ☃"}\n`
    for (let pad = 0; pad < 96; pad += 1) {
      const names = new Set<string>()
      await addImageNames(fromText(`${'x'.repeat(pad)}${mention}`), names, 32)
      expect([...names], `cut at ${String(pad)}`).toEqual([name])
    }
  })

  it('finds names in Windows paths, escaped in JSON', async () => {
    const names = new Set<string>()
    await addImageNames(fromText(String.raw`{"text":"C:\\Users\\a\\AppData\\Roaming\\apiary\\pasted-images\\shot.webp"}`), names)
    expect([...names]).toEqual(['shot.webp'])
  })

  it('reads a large transcript one chunk at a time, never the whole file', async () => {
    const lengths: number[] = []
    const names = new Set<string>()
    const text = `${'{"type":"assistant"}\n'.repeat(20_000)}pasted-images/late.png\n`
    await addImageNames(fromText(text, (n) => lengths.push(n)), names, 4096)
    expect(names.has('late.png')).toBe(true)
    expect(Math.max(...lengths)).toBe(4096)
    expect(lengths.length).toBeGreaterThan(text.length / 4096)
  })

  it('skips transcripts last modified before the oldest image, and unreadable ones', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-referenced-'))
    try {
      const fresh = join(dir, 'fresh.jsonl')
      const stale = join(dir, 'stale.jsonl')
      writeFileSync(fresh, 'pasted-images/kept.png\n')
      writeFileSync(stale, 'pasted-images/stale.png\n')
      const old = new Date('2026-01-01T00:00:00Z')
      utimesSync(stale, old, old)
      const names = await imagesNamedIn([fresh, stale, join(dir, 'gone.jsonl')], Date.parse('2026-06-01T00:00:00Z'), 8)
      expect([...names]).toEqual(['kept.png'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
