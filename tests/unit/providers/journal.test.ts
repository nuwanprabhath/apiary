import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import type { TranscriptBlock, TranscriptMessage } from '@shared/domain/transcript'
import { createSessionJournal } from '../../../src/main/providers/journal/journal'
import type { SessionJournal } from '../../../src/main/providers/journal/types'
import { extractMeta } from '../../../src/main/scanner/sessionScanner'
import { TranscriptReader } from '../../../src/main/transcript/transcriptReader'
import { extractLineText } from '../../../src/main/search/extractText'
import { sessionFileIn } from '../../../src/main/sources/claudeProjects'

const id = asSessionId('11111111-1111-1111-1111-111111111111')
const START = Date.parse('2026-01-05T10:00:00Z')
const LATER = Date.parse('2026-01-06T10:00:00Z')
const NOW = Date.parse('2026-12-24T10:00:00Z')

let root: string
let file: string
let journal: SessionJournal
const textReplaced = vi.fn()
const updateEngine = vi.fn()

const msg = (role: 'user' | 'assistant', text: string, over: Partial<TranscriptMessage> = {}): TranscriptMessage => ({
  uuid: `u-${text.slice(0, 20)}`, role, timestampMs: START + 1000, isSidechain: false, blocks: [{ type: 'text', text }], ...over,
})
const replayed = (role: 'user' | 'assistant', text: string, blocks?: TranscriptBlock[]): TranscriptMessage =>
  msg(role, text, { uuid: `other-${Math.random()}`, timestampMs: null, ...(blocks ? { blocks } : {}) })

const read = async (): Promise<TranscriptMessage[]> => (await new TranscriptReader().readTranscriptPage(file)).messages
const texts = async (): Promise<string[]> => (await read()).map((m) => m.blocks.map((b) => ('text' in b ? b.text : b.type)).join('|'))
const times = async (): Promise<(number | null)[]> => (await read()).map((m) => m.timestampMs)

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'apiary-journal-'))
  file = sessionFileIn(root, '/work/my.repo', id)
  textReplaced.mockClear()
  updateEngine.mockClear()
  journal = createSessionJournal({ root, textReplaced, updateEngine, now: () => NOW })
  await journal.create({ sessionId: id, cwd: '/work/my.repo', title: 'A title', startedAtMs: START })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('SessionJournal', () => {
  it('is listable from its first line, private, and made once', async () => {
    const meta = await extractMeta(file)
    expect(meta).toMatchObject({ sessionId: id, cwd: '/work/my.repo', title: 'A title', startedAtMs: START, lastActiveAtMs: START, firstPrompt: null })
    expect(statSync(file).mode & 0o777).toBe(0o600)
    await journal.create({ sessionId: id, cwd: '/elsewhere', title: 'Another', startedAtMs: NOW })
    expect((await extractMeta(file)).title).toBe('A title')
    expect(readdirSync(root)).toHaveLength(1)
  })

  it('the transcript reader reads it back, and the scanner and indexer see the same', async () => {
    const asked = msg('user', 'please list')
    const answered = msg('assistant', '', {
      uuid: 'a1', model: 'gem', effort: 'high',
      blocks: [{ type: 'thinking', text: 'hm' }, { type: 'text', text: 'here' }, { type: 'tool_use', id: 't1', name: 'ls', input: { dir: '.' } }],
    })
    const result = msg('user', '', { uuid: 'r1', blocks: [{ type: 'tool_result', toolUseId: 't1', content: 'a b', isError: false }] })
    await journal.append(id, [asked, answered, result])
    expect((await read()).map(({ index: _index, ...m }) => m)).toEqual([asked, answered, result])
    expect((await extractMeta(file)).firstPrompt).toBe('please list')
    const indexed = readFileSync(file, 'utf8').split('\n').map((l) => extractLineText(l) ?? '').join(' ')
    expect(indexed).toContain('please list')
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('a torn line costs no later message', async () => {
    await journal.append(id, [msg('user', 'one')])
    appendFileSync(file, '{"type":"assistant","uuid":"torn","mess')
    await journal.append(id, [msg('assistant', 'two')])
    expect(await texts()).toEqual(['one', 'two'])
    appendFileSync(file, 'garbage without a newline')
    await journal.setTitle(id, 'New')
    expect(await texts()).toEqual(['one', 'two'])
    expect((await extractMeta(file)).title).toBe('New')
  })

  it('a journal over 1 MB keeps its title', async () => {
    const big = 'x'.repeat(200_000)
    for (let i = 0; i < 7; i += 1) await journal.append(id, [msg('assistant', `${i}${big}`)])
    expect(statSync(file).size).toBeGreaterThan(1_000_000)
    expect((await extractMeta(file)).title).toBe('A title')
  })

  it('a message too long for one line is cut short, never skipped by the reader', async () => {
    await journal.append(id, [msg('assistant', '"'.repeat(2_000_000)), msg('user', 'after')])
    const got = await texts()
    expect(got).toHaveLength(2)
    expect(got[0]?.startsWith('""')).toBe(true)
  })

  it('writes appends made at once in order', async () => {
    await Promise.all(['a', 'b', 'c'].map((t) => journal.append(id, [msg('user', t)])))
    expect(await texts()).toEqual(['a', 'b', 'c'])
  })

  it('dates the session by its last message, and renaming it does not move that', async () => {
    await journal.append(id, [msg('assistant', 'x'.repeat(100_000), { timestampMs: LATER })])
    expect((await extractMeta(file)).lastActiveAtMs).toBe(LATER)
    await journal.setTitle(id, 'Renamed')
    expect(await extractMeta(file)).toMatchObject({ title: 'Renamed', lastActiveAtMs: LATER, startedAtMs: START })
  })

  it('refuses an id that is not a file name, and a write to a journal that is not there', async () => {
    await expect(journal.create({ sessionId: asSessionId('../x'), cwd: '/w', title: null, startedAtMs: START })).rejects.toThrow()
    await expect(journal.append(asSessionId('22222222-2222-2222-2222-222222222222'), [msg('user', 'a')])).rejects.toThrow('journal')
  })

  describe('reconcile', () => {
    const thought: TranscriptMessage = msg('assistant', 'done', { blocks: [{ type: 'thinking', text: 'hm' }, { type: 'text', text: 'done' }] })
    beforeEach(async () => { await journal.append(id, [msg('user', 'go'), thought]) })

    it('keeps everything when the replay lost a message, adds what is new after it, and adds it once', async () => {
      await journal.append(id, [msg('user', 'more'), msg('assistant', 'I was about')])
      const replay = [replayed('user', 'go'), replayed('user', 'said in a terminal'), replayed('assistant', 'answered there')]
      expect(await journal.reconcile(id, replay, LATER)).toBe('kept')
      const all = ['go', 'hm|done', 'more', 'I was about', 'said in a terminal', 'answered there']
      expect(await texts()).toEqual(all)
      expect(await journal.reconcile(id, replay, LATER)).toBe('kept')
      expect(await texts()).toEqual(all)
      expect(textReplaced).not.toHaveBeenCalled()
    })

    it('fills in an unfinished message when nothing else is missing', async () => {
      await journal.append(id, [msg('user', 'more'), msg('assistant', 'I was about')])
      const replay = [replayed('user', 'go'), replayed('assistant', 'done'), replayed('user', 'more'), replayed('assistant', 'I was about to finish')]
      expect(await journal.reconcile(id, replay, LATER)).toBe('rewritten')
      expect(await texts()).toEqual(['go', 'hm|done', 'more', 'I was about to finish'])
    })

    it('counts what was said twice, and a result as well as its call', async () => {
      const used = msg('assistant', '', { uuid: 't:use', blocks: [{ type: 'tool_use', id: 't', name: 'ls', input: {} }] })
      const result = msg('user', '', { uuid: 't:result', blocks: [{ type: 'tool_result', toolUseId: 't', content: 'a b', isError: false }] })
      await journal.append(id, [used, result, msg('user', 'go', { uuid: 'again' })])
      const replay = [replayed('user', 'go'), replayed('assistant', 'done'), { ...used, uuid: 'x' }]
      expect(await journal.reconcile(id, [...replay, { ...result, uuid: 'y' }], LATER)).toBe('kept')
      expect(await journal.reconcile(id, [...replay, replayed('user', 'go')], LATER)).toBe('kept')
      expect((await texts()).filter((t) => t === 'go')).toHaveLength(2)
      expect(await texts()).toContain('tool_result')
    })

    it('a plan, which no replay repeats, is neither missed nor dropped', async () => {
      await journal.append(id, [msg('assistant', '- [x] look', { uuid: 'plan-1' })])
      const agreeing = [replayed('user', 'go'), replayed('assistant', 'done')]
      expect(await journal.reconcile(id, agreeing, LATER)).toBe('same')
      expect(await journal.reconcile(id, [replayed('user', 'earlier'), ...agreeing], LATER)).toBe('appended')
      expect(await texts()).toEqual(['go', 'hm|done', '- [x] look', 'earlier'])
    })

    it('is the same for a replay that differs only in ids, times or thinking', async () => {
      const before = readFileSync(file, 'utf8')
      expect(await journal.reconcile(id, [replayed('user', 'go'), replayed('assistant', 'done')], LATER)).toBe('same')
      expect(readFileSync(file, 'utf8')).toBe(before)
      expect(textReplaced).not.toHaveBeenCalled()
    })

    it('a replay without times keeps the known ones', async () => {
      const replay = [replayed('user', 'go'), replayed('assistant', 'done'), replayed('user', 'more')]
      expect(await journal.reconcile(id, replay, LATER)).toBe('appended')
      expect(await times()).toEqual([START + 1000, START + 1000, LATER])
      expect((await extractMeta(file)).lastActiveAtMs).toBe(LATER)
      expect(await journal.reconcile(id, replay, NOW)).toBe('same')
    })

    it('rewrites when an earlier part differs, keeping the times and thinking of what it knew', async () => {
      const replay = [replayed('user', 'first, in a terminal'), replayed('user', 'go'), replayed('assistant', 'done')]
      expect(await journal.reconcile(id, replay, LATER)).toBe('rewritten')
      expect(await texts()).toEqual(['first, in a terminal', 'go', 'hm|done'])
      expect(await times()).toEqual([LATER, START + 1000, START + 1000])
      expect((await extractMeta(file))).toMatchObject({ title: 'A title', startedAtMs: START })
      expect(textReplaced).toHaveBeenCalledWith(id)
      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(readdirSync(join(file, '..'))).toHaveLength(1)
    })

    it('reads a pasted or relayed message the same on both sides', async () => {
      const pasted = '<pasted_content id="ab">text</pasted_content id="ab">'
      await journal.append(id, [msg('user', pasted)])
      const replay = [replayed('user', 'go'), replayed('assistant', 'done'), replayed('user', pasted)]
      expect(await journal.reconcile(id, replay, LATER)).toBe('same')
    })

    it('does not erase what it holds for an empty replay', async () => {
      expect(await journal.reconcile(id, [], LATER)).toBe('kept')
      expect(await texts()).toEqual(['go', 'hm|done'])
    })
  })

  it('trim keeps the session listed, removes its text and marks it for a load', async () => {
    await journal.append(id, [msg('user', 'secret words', { timestampMs: LATER })])
    await journal.trim(id)
    expect(readFileSync(file, 'utf8')).not.toContain('secret words')
    expect(await read()).toEqual([])
    expect(await extractMeta(file)).toMatchObject({ title: 'A title', cwd: '/work/my.repo', startedAtMs: START, lastActiveAtMs: LATER })
    expect(updateEngine).toHaveBeenCalledWith(id, { needsLoad: true })
    expect(textReplaced).toHaveBeenCalledWith(id)
    await journal.trim(asSessionId('22222222-2222-2222-2222-222222222222'))
  })
})
