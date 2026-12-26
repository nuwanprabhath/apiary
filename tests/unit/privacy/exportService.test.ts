import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExportService, type ExportServiceDeps } from '../../../src/main/privacy/exportService'

let root: string
const NOW = Date.UTC(2026, 10, 25, 12)

const deps = (over: Partial<ExportServiceDeps> = {}): ExportServiceDeps => ({
  pickFolder: async () => root,
  now: () => NOW,
  journals: null,
  digests: () => [{ sessionId: 's1', topic: { title: 'Auth' } }],
  residents: () => [{ id: 'regent', history: () => [{ id: '1', role: 'user', text: 'hi', at: 1, streaming: false }], notes: () => ({ k: 'v' }), waitingNotes: () => [{ id: 'n1', text: 'news', label: 'News', at: 1 }], programData: async () => null }],
  settings: () => ({ theme: 'x', gdprStrictMode: true }),
  escalations: () => [{ id: 'e1', summary: 'Ship?' }],
  regentSessions: () => ({ watches: [], messages: [{ id: 'm1' }] }),
  ...over,
})

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'apiary-export-test-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const mode = (p: string): number => statSync(p).mode & 0o777

describe('the export', () => {
  it('writes digests, residents, settings and a README into a private dated folder', async () => {
    const dir = await createExportService(deps()).export()
    expect(dir).toBe(join(root, 'apiary-export-2026-11-25'))
    if (dir === null) return
    expect(readdirSync(dir).sort()).toEqual(['README.txt', 'digests.json', 'escalations.json', 'regent-sessions.json', 'residents', 'settings.json'])
    expect(JSON.parse(readFileSync(join(dir, 'escalations.json'), 'utf8'))).toEqual([{ id: 'e1', summary: 'Ship?' }])
    expect(JSON.parse(readFileSync(join(dir, 'regent-sessions.json'), 'utf8'))).toEqual({ watches: [], messages: [{ id: 'm1' }] })
    expect(JSON.parse(readFileSync(join(dir, 'digests.json'), 'utf8'))).toEqual([{ sessionId: 's1', topic: { title: 'Auth' } }])
    expect(JSON.parse(readFileSync(join(dir, 'residents', 'regent', 'notes.json'), 'utf8'))).toEqual({ k: 'v' })
    expect(JSON.parse(readFileSync(join(dir, 'residents', 'regent', 'waiting-notes.json'), 'utf8'))).toEqual([{ id: 'n1', text: 'news', label: 'News', at: 1 }])
    expect(JSON.parse(readFileSync(join(dir, 'residents', 'regent', 'history.json'), 'utf8'))).toHaveLength(1)
    expect(mode(dir)).toBe(0o700)
    expect(mode(join(dir, 'residents', 'regent'))).toBe(0o700)
    for (const f of ['README.txt', 'digests.json', 'settings.json', 'residents/regent/history.json', 'residents/regent/waiting-notes.json']) expect(mode(join(dir, f))).toBe(0o600)
  })

  it('writes no token', async () => {
    const dir = await createExportService(deps()).export()
    if (dir === null) throw new Error('no export')
    const all = ['digests.json', 'settings.json', 'residents/regent/history.json'].map((f) => readFileSync(join(dir, f), 'utf8')).join('')
    expect(all).not.toMatch(/xox[a-z]-|token/i)
  })

  it('adds what a resident\'s program keeps, private, under its own file name only; a program that fails leaves the rest', async () => {
    const dir = await createExportService(deps({
      residents: () => [
        { id: 'scout', history: () => [], notes: () => ({}), waitingNotes: () => [], programData: async () => ({ file: '../../tka.json', text: '{"tickets":[{"iid":7}]}' }) },
        { id: 'broken', history: () => [], notes: () => ({}), waitingNotes: () => [], programData: async () => { throw new Error('python3: not found') } },
      ],
    })).export()
    if (dir === null) throw new Error('no export')
    expect(JSON.parse(readFileSync(join(dir, 'residents', 'scout', 'tka.json'), 'utf8'))).toEqual({ tickets: [{ iid: 7 }] })
    expect(mode(join(dir, 'residents', 'scout', 'tka.json'))).toBe(0o600)
    expect(readdirSync(join(dir, 'residents', 'broken')).sort()).toEqual(['history.json', 'notes.json', 'waiting-notes.json'])
  })

  it('does nothing when the person cancels the dialog', async () => {
    expect(await createExportService(deps({ pickFolder: async () => null })).export()).toBeNull()
    expect(readdirSync(root)).toEqual([])
  })
})

describe('exporting the journals', () => {
  it('copies each journal, private, never following a link, and the README says so', async () => {
    const journals = join(root, 'journals')
    mkdirSync(join(journals, 'antigravity', '-w'), { recursive: true })
    writeFileSync(join(journals, 'antigravity', '-w', 'a1.jsonl'), 'wombat\n')
    writeFileSync(join(root, 'elsewhere'), 'secret')
    symlinkSync(join(root, 'elsewhere'), join(journals, 'antigravity', '-w', 'b2.jsonl'))

    const dir = await createExportService(deps({ journals })).export()

    const out = join(dir ?? '', 'journals', 'antigravity', '-w')
    expect(readdirSync(out)).toEqual(['a1.jsonl'])
    expect(readFileSync(join(out, 'a1.jsonl'), 'utf8')).toBe('wombat\n')
    expect(mode(join(out, 'a1.jsonl'))).toBe(0o600)
    expect(readFileSync(join(dir ?? '', 'README.txt'), 'utf8')).toContain('journals/')
  })
})
