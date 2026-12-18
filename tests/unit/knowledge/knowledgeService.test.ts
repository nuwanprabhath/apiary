import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

describe('KnowledgeService.read, paged', () => {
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
  const said = (role: 'user' | 'assistant', content: unknown): string => JSON.stringify({ type: role, message: { content } })

  it('lastAnswer is the last assistant text, line breaks kept, without the tool calls after it', async () => {
    const answer = 'Done.\n\n- !1948 merged\n- !1950 merged'
    const k = serviceFor([
      said('user', 'go'),
      said('assistant', [{ type: 'text', text: 'an older answer' }]),
      said('assistant', [{ type: 'text', text: answer }]),
      said('assistant', [{ type: 'tool_use', name: 'Bash', input: {} }]),
      said('user', [{ type: 'tool_result', content: 'ok' }]),
    ])
    expect(await k.read(id, { lastAnswer: true, maxChars: 4000 })).toBe(answer)
  })

  it('lastAnswer pages a long answer with offset, each page saying where to read on, until the whole answer is read', async () => {
    const answer = Array.from({ length: 300 }, (_, i) => `line ${String(i)} of a long report`).join('\n')
    const k = serviceFor([said('assistant', [{ type: 'text', text: answer }])])
    let offset = 0
    let read = ''
    for (let page = 0; page < 20; page++) {
      const out = await k.read(id, { lastAnswer: true, offset, maxChars: 2000 }) ?? ''
      expect(out.length).toBeLessThanOrEqual(2000)
      const footer = /\n\[characters (\d+)–(\d+) of (\d+)(?:; read on with offset (\d+))?\]$/.exec(out)
      expect(footer).not.toBeNull()
      read += out.slice(0, out.length - (footer?.[0].length ?? 0))
      if (footer?.[4] === undefined) break
      offset = Number(footer[4])
    }
    expect(read).toBe(answer)
  })

  it('fromLine reads forward from that line and names the line to read on from', async () => {
    const raw = Array.from({ length: 200 }, (_, i) => said(i % 2 === 0 ? 'user' : 'assistant', `message number ${String(i + 1)}`))
    const k = serviceFor(raw)
    const whole = new Set<number>()
    let from = 150
    for (let page = 0; page < 30; page++) {
      const out = await k.read(id, { fromLine: from, maxChars: 400 }) ?? ''
      expect(out.length).toBeLessThanOrEqual(400)
      expect(out.startsWith(`${String(from)}: `)).toBe(true)
      for (const l of out.split('\n')) {
        const n = Number(l.split(':')[0])
        if (l.endsWith(`message number ${String(n)}`)) whole.add(n)
      }
      const next = /\[read on with fromLine (\d+)\]$/.exec(out)?.[1]
      if (next === undefined) break
      expect(Number(next)).toBeGreaterThan(from)
      from = Number(next)
    }
    expect([...whole].sort((a, b) => a - b)).toEqual(Array.from({ length: 51 }, (_, i) => 150 + i))
    const last = await k.read(id, { fromLine: 195, maxChars: 4000 }) ?? ''
    expect(last.split('\n').map((l) => l.split(':')[0])).toEqual(['195', '196', '197', '198', '199', '200'])
  })

  it('fromLine moves past a single line longer than the read instead of repeating it', async () => {
    const k = serviceFor([said('user', 'x'.repeat(3000)), said('assistant', 'short')])
    const out = await k.read(id, { fromLine: 1, maxChars: 500 }) ?? ''
    expect(out).toMatch(/\[read on with fromLine 2 \(line 1 was cut/)
  })
})

describe('KnowledgeService.find', () => {
  let root = ''
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('never lists a resident session and cuts a first-prompt title to 80 characters', async () => {
    root = mkdtempSync(join(tmpdir(), 'apiary-find-'))
    const residents = join(root, 'residents')
    const regentCwd = join(residents, 'regent')
    const repo = join(root, 'repo')
    for (const d of [regentCwd, repo]) mkdirSync(d, { recursive: true })
    const session = (sessionId: string, cwd: string, title: string | null, firstPrompt: string | null, at: number) => ({
      sessionId, cwd, projectPath: cwd, title, firstPrompt, gitBranch: null, lastActiveAtMs: at, fileMtimeMs: at,
    })
    const rows = [
      session('regent', regentCwd, 'Regent', null, 3),
      session('work', repo, null, 'Investigate the failing pipeline '.repeat(10), 2),
    ]
    const service = new KnowledgeService({
      store: { getSession: (sid: string) => rows.find((r) => r.sessionId === sid) ?? null, visibleSessions: () => [] },
      search: { sessionsWithRefs: () => ['regent', 'work'], search: () => Promise.resolve([]) },
      knowledge: { search: () => [] },
      residentsDir: residents,
    } as unknown as ConstructorParameters<typeof KnowledgeService>[0])
    const hits = await service.find('#12', 10)
    expect(hits.map((h) => h.sessionId)).toEqual(['work'])
    expect(hits[0]?.title.length).toBeLessThanOrEqual(80)
    expect(hits[0]?.title.endsWith('…')).toBe(true)
  })
})

describe('renderLine with times', () => {
  it('prefixes the local HH:MM of the entry timestamp, only when asked', () => {
    const ts = '2026-12-17T03:07:00.000Z'
    const line = JSON.stringify({ type: 'user', timestamp: ts, message: { content: 'hi' } })
    const d = new Date(ts)
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    expect(renderLine(4, line, 100, true)).toBe(`4: ${hhmm} User: hi`)
    expect(renderLine(4, line, 100)).toBe('4: User: hi')
  })
})
