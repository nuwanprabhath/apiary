import { describe, expect, it } from 'vitest'
import type { GitlabReadRequest } from '@shared/gitlabReads'
import { gitlabAnswer } from '../../../src/main/proactive/gitlabAnswer'

const read = (answer: unknown, part: Partial<GitlabReadRequest>): string =>
  gitlabAnswer(answer, { path: '/x', fromLine: null, search: null, fields: null, ...part }, false)
const FILE = Array.from({ length: 5000 }, (_, i) => (i === 2999 ? '  CLAUDE_MODEL: opus' : `line ${String(i + 1)} of the file`)).join('\n')

describe('reading part of a long GitLab answer', () => {
  it('reads a file on from a line, saying which lines and where to go on, to its end', () => {
    const seen: string[] = []
    let from: number | null = 1
    while (from !== null) {
      const page: string = read(FILE, { fromLine: from })
      expect(page.length).toBeLessThan(20_200)
      seen.push(...page.split('\n').slice(1))
      from = Number(/fromLine: (\d+)\]/.exec(page)?.[1] ?? 0) || null
    }
    expect(seen.join('\n')).toBe(FILE)
    expect(() => read('one\ntwo\n', { fromLine: 3 })).toThrow('has 2 lines')
  })

  it('finds words past the cut, any case, with the lines around them numbered', () => {
    expect(read(FILE, { search: 'claude_model' })).toBe([
      '[1 lines of 5000 hold "claude_model"]', '2998: line 2998 of the file', '2999: line 2999 of the file', '3000:   CLAUDE_MODEL: opus',
      '3001: line 3001 of the file', '3002: line 3002 of the file',
    ].join('\n'))
    expect(read(FILE, { search: 'nothing like it' })).toBe('[no line of 5000 holds "nothing like it"]')
  })

  it('says how many matches are left out and where to search on, and the next search starts there', () => {
    const page = read(FILE, { search: 'of the file' })
    expect(page.length).toBeLessThan(20_300)
    const next = Number(/search on with fromLine: (\d+)\]/.exec(page)?.[1])
    expect(page).toContain(`${String(next - 1)}: `)
    expect(read(FILE, { search: 'of the file', fromLine: next })).toContain(`\n${String(next)}: `)
  })

  it('shows what is around a match in one very long line', () => {
    const found = read(`${'a'.repeat(50_000)}NEEDLE${'b'.repeat(50_000)}`, { search: 'needle' })
    expect(found).toContain('aNEEDLEb')
    expect(found.length).toBeLessThan(600)
  })

  it('keeps only the named keys, wherever they are, of an answer and of a JSON file', () => {
    const board = { made: 'x', specs: [{ name: 'a.cy.js', log: 'long', triage: { bug_likelihood: 'high', why: 'y' } }, { log: 'none' }] }
    const kept = '{"specs":[{"name":"a.cy.js","triage":{"bug_likelihood":"high"}}]}'
    expect(read(board, { fields: ['name', 'bug_likelihood'] })).toBe(kept)
    expect(read(JSON.stringify(board), { fields: ['name', 'bug_likelihood'] })).toBe(kept)
    expect(() => read(board, { fields: ['nope'] })).toThrow('Its first keys are: made, specs')
    expect(() => read('plain text', { fields: ['name'] })).toThrow('plain text')
  })

  it('searches a list entry by entry, after the keys were picked', () => {
    const jobs = [{ id: 1, name: 'lint', user: 'long' }, { id: 2, name: 'cypress 4', user: 'long' }]
    expect(read(jobs, { fields: ['id', 'name'], search: 'cypress' })).toContain('2: {"id":2,"name":"cypress 4"}')
  })
})
