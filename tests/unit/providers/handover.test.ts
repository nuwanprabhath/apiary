import fs, { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { HANDOVER_MAX_CHARS } from '@shared/domain/provider'
import { CLOSING_LINE, draftHandover, FIRST_REQUEST_MAX_CHARS } from '../../../src/main/sessions/handover'

let dir = ''
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'handover-')) })
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

let n = 0
const line = (type: 'user' | 'assistant', content: unknown, extra: Record<string, unknown> = {}): string =>
  `${JSON.stringify({ type, uuid: `u${String(n += 1)}`, timestamp: '2026-01-01T00:00:00.000Z', cwd: '/w', message: { role: type, content }, ...extra })}\n`
const said = (role: 'user' | 'assistant', text: string): string => line(role, [{ type: 'text', text }])
const toolUse = (id: string): string => line('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command: 'SECRET-COMMAND' } }])
const toolResult = (id: string, content: string): string => line('user', [{ type: 'tool_result', tool_use_id: id, content }])

const file = (...lines: string[]): string => {
  const path = join(dir, `${String(n += 1)}.jsonl`)
  writeFileSync(path, lines.join(''))
  return path
}

const input = (path: string) => ({ file: path, from: 'Claude', title: 'Fix billing', folder: '/work/app', branch: 'fix/billing', firstPrompt: null, terminalMissing: false })

describe('the handover draft', () => {
  it('has the title, folder, branch, everything both sides said in order, and the closing line', () => {
    const path = file(said('user', 'FIRST-ASK'), said('assistant', 'MIDDLE-ANSWER'), said('user', 'LAST-ASK'), said('assistant', 'LAST-ANSWER'))
    const { text, carried } = draftHandover(input(path))
    expect(carried).toBe('whole')
    for (const part of ['Title: Fix billing', 'Folder: /work/app', 'Branch: fix/billing']) expect(text).toContain(part)
    expect(text).toContain('User: FIRST-ASK\n\nClaude: MIDDLE-ANSWER\n\nUser: LAST-ASK\n\nClaude: LAST-ANSWER')
    expect(text.endsWith(CLOSING_LINE)).toBe(true)
  })

  it('puts the old agent’s own note before the conversation', () => {
    const { text } = draftHandover(input(file(said('user', 'THE-ASK'), said('assistant', 'THE-ANSWER'))), 'WRITTEN-NOTE')
    expect(text.indexOf('WRITTEN-NOTE')).toBeGreaterThan(-1)
    expect(text.indexOf('WRITTEN-NOTE')).toBeLessThan(text.indexOf('User: THE-ASK'))
    expect(text.endsWith(CLOSING_LINE)).toBe(true)
  })

  it('carries a conversation that was itself handed over, with one closing line', () => {
    const before = draftHandover({ ...input(file(said('user', 'OLDEST-ASK'), said('assistant', 'OLDEST-ANSWER'))), from: 'Antigravity' }).text
    const { text } = draftHandover(input(file(said('user', before), said('assistant', 'IT STANDS THERE'), said('user', 'NEWEST-ASK'))))
    for (const part of ['OLDEST-ASK', 'Antigravity: OLDEST-ANSWER', 'IT STANDS THERE', 'NEWEST-ASK']) expect(text).toContain(part)
    expect(text.split(CLOSING_LINE)).toHaveLength(2)
  })

  it('a conversation too long to carry keeps its newest messages whole and every request, shortened', () => {
    const turns = Array.from({ length: 40 }, (_, i) => [
      said('user', `ASK-${String(i)}. ${'q'.repeat(2000)} ASK-END-${String(i)}.`), said('assistant', `ANSWER-${String(i)}. ${'a'.repeat(6000)} ANSWER-END-${String(i)}.`),
    ]).flat()
    const { text, carried } = draftHandover(input(file(...turns)))
    expect(carried).toBe('shortened')
    expect(text.length).toBeLessThanOrEqual(HANDOVER_MAX_CHARS)
    expect(text.length).toBeGreaterThan(HANDOVER_MAX_CHARS * 0.7)
    for (let i = 0; i < 40; i++) expect(text).toContain(`ASK-${String(i)}.`)
    for (const whole of ['ASK-END-0.', 'ASK-END-39.', 'ANSWER-39.', 'ANSWER-END-39.', 'ANSWER-END-30.']) expect(text).toContain(whole)
    for (const left of ['ANSWER-0.', 'ANSWER-END-10.', 'ASK-END-5.']) expect(text).not.toContain(left)
    expect(text.indexOf('ASK-3.')).toBeLessThan(text.indexOf('ASK-4.'))
  })

  it('one message too long to carry keeps its end, and a very long first request its start', () => {
    const { text } = draftHandover(input(file(
      said('user', `FIRST-START ${'f'.repeat(FIRST_REQUEST_MAX_CHARS * 2)} FIRST-END`), said('assistant', `LONG-START ${'l'.repeat(HANDOVER_MAX_CHARS * 2)} LONG-END`),
    )))
    expect(text.length).toBeLessThanOrEqual(HANDOVER_MAX_CHARS)
    expect(text).toContain('FIRST-START')
    expect(text).toContain('LONG-END')
    expect(text).not.toContain('LONG-START')
  })

  it('never contains tool output', () => {
    const path = file(
      said('user', 'run the tests'), toolUse('t1'), toolResult('t1', 'TOOL-OUTPUT'), said('assistant', 'they pass'),
      line('user', [{ type: 'text', text: '<local-command-stdout>LOCAL-OUTPUT</local-command-stdout>' }]),
      line('user', [{ type: 'text', text: 'META-TEXT' }], { isMeta: true }),
      line('assistant', [{ type: 'text', text: 'SIDE-TEXT' }], { isSidechain: true }),
      line('assistant', [{ type: 'thinking', thinking: 'THOUGHT' }]),
    )
    const draft = draftHandover(input(path))
    for (const hidden of ['TOOL-OUTPUT', 'SECRET-COMMAND', 'LOCAL-OUTPUT', 'META-TEXT', 'SIDE-TEXT', 'THOUGHT']) expect(draft.text).not.toContain(hidden)
    expect(draft.text).toContain('User: run the tests\n\nClaude: they pass')
  })

  it('reads a message longer than one chunk, and characters split between chunks', () => {
    const wide = `WIDE-START ${'é€'.repeat(60_000)} WIDE-END`
    const { text } = draftHandover(input(file(said('user', 'hello'), said('assistant', wide))))
    expect(text).toContain('é€é€ WIDE-END')
    expect(text).not.toContain('\uFFFD')
  })

  it('is empty for a conversation in which nothing was said, or whose file is gone', () => {
    expect(draftHandover(input(file(toolUse('t1'))))).toEqual({ text: '', carried: null })
    expect(draftHandover(input(join(dir, 'none.jsonl')))).toEqual({ text: '', carried: null })
  })

  it('reads a large transcript once, and decodes none of its tool calls and output', () => {
    const path = join(dir, 'large.jsonl')
    const block = [toolUse('t'), toolResult('t', 'z'.repeat(20_000)), said('assistant', 'w'.repeat(2000))].join('')
    writeFileSync(path, [said('user', 'THE-FIRST'), block.repeat(500), said('user', 'THE-LAST')].join(''))
    const read = vi.spyOn(fs, 'readSync')
    const parse = vi.spyOn(JSON, 'parse')
    syncBuiltinESMExports()
    try {
      const { text } = draftHandover(input(path))
      expect(text).toContain('THE-FIRST')
      expect(text).toContain('THE-LAST')
      // Once from its end, and one step at its start for the first request.
      const bytesRead = read.mock.results.reduce((sum, r) => sum + Number(r.value), 0)
      expect(bytesRead).toBeGreaterThan(statSync(path).size)
      expect(bytesRead).toBeLessThan(statSync(path).size + 1024 * 1024)
      // 500 answers, two requests, and the first request again.
      expect(parse).toHaveBeenCalledTimes(503)
    } finally {
      read.mockRestore()
      parse.mockRestore()
      syncBuiltinESMExports()
    }
  })
})
