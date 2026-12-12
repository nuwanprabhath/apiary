import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import { renderLine } from '../../../src/main/knowledge/digester'
import { KnowledgeService } from '../../../src/main/knowledge/knowledgeService'
import { queryTokens } from '../../../src/main/search/searchIndex'

const row = (i: number, text: string): string =>
  JSON.stringify({ type: i % 2 === 0 ? 'user' : 'assistant', message: { content: text } })

/** The read as it was: every line rendered, then the tail or the best matches picked. */
function reference(raw: string[], query: string | undefined, maxChars: number): string {
  const lines = raw.flatMap((l, k) => renderLine(k + 1, l, 20_000) ?? []).map((text) => ({ n: Number.parseInt(text, 10), text }))
  let picked = lines
  const tokens = queryTokens(query ?? '')
  const scored = lines
    .map((l, i) => ({ i, score: tokens.filter((t) => l.text.toLowerCase().includes(t)).length }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.i - a.i)
    .slice(0, 5)
  if (scored.length > 0) {
    const keep = new Set<number>()
    for (const { i } of scored) for (let k = Math.max(0, i - 3); k <= Math.min(lines.length - 1, i + 3); k++) keep.add(k)
    picked = [...keep].sort((a, b) => a - b).flatMap((i) => lines[i] ?? [])
  }
  const fromStart = query !== undefined
  const ordered = fromStart ? picked : [...picked].reverse()
  const kept: string[] = []
  let used = 0
  for (const l of ordered) {
    const text = l.text.length + 1 > maxChars - used ? l.text.slice(0, Math.max(0, maxChars - used - 1)) : l.text
    if (text === '') break
    kept.push(text)
    used += text.length + 1
    if (used >= maxChars) break
  }
  return (fromStart ? kept : kept.reverse()).join('\n')
}

describe('KnowledgeService.read', () => {
  let dir = ''
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  const serviceFor = (raw: string[]): KnowledgeService => {
    dir = mkdtempSync(join(tmpdir(), 'apiary-read-'))
    const filePath = join(dir, 's.jsonl')
    writeFileSync(filePath, raw.join('\n'))
    const store = { getSession: () => ({ filePath }), visibleSessions: () => [] }
    return new KnowledgeService({ store, search: {}, knowledge: {} } as unknown as ConstructorParameters<typeof KnowledgeService>[0])
  }
  const id = asSessionId('s')

  it('reads the same tail and the same matches as reading every line', async () => {
    const raw: string[] = []
    for (let i = 0; i < 400; i++) {
      if (i % 37 === 5) raw.push('')
      raw.push(i % 3 === 0 ? 'not json' : row(i, `message ${String(i)} ${i % 50 === 7 ? 'needle' : i % 80 === 9 ? 'needle haystack' : 'plain'}`))
    }
    const service = serviceFor(raw)
    for (const max of [200, 1500, 100_000]) {
      expect(await service.read(id, { maxChars: max })).toBe(reference(raw, undefined, max))
      expect(await service.read(id, { query: 'needle haystack', maxChars: max })).toBe(reference(raw, 'needle haystack', max))
      expect(await service.read(id, { query: 'absent', maxChars: max })).toBe(reference(raw, 'absent', max))
    }
  })
})
