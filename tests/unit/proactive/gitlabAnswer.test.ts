import { describe, expect, it } from 'vitest'
import type { GitlabReadRequest } from '@shared/gitlabReads'
import { gitlabAnswer, hideSecrets } from '../../../src/main/proactive/gitlabAnswer'

const read = (answer: unknown, part: Partial<GitlabReadRequest>): string =>
  gitlabAnswer(answer, { path: '/x', fromLine: null, search: null, fields: null, maxChars: null, ...part }, false)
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

  it('pages a long list of a JSON answer by size: every page fits, whole lines, and together they are all of it', () => {
    const list = Array.from({ length: 60 }, (_, i) => ({ id: `t${String(i)}`, ask: `question ${String(i)} ${'w'.repeat(150)}` }))
    const answer = { needs_owner: list, tasks: 'x'.repeat(9000) }
    const seen: string[] = []
    let from: number | null = null
    let pages = 0
    do {
      const page: string = read(answer, { fields: ['needs_owner'], maxChars: 4000, fromLine: from })
      expect(page.length).toBeLessThan(4100)
      expect(page).toMatch(/^\[lines \d+ to \d+ of \d+/)
      seen.push(...page.split('\n').slice(1))
      from = Number(/read on with fromLine: (\d+)\]/.exec(page)?.[1] ?? 0) || null
      pages += 1
    } while (from !== null)
    expect(pages).toBeGreaterThan(2)
    expect(JSON.parse(seen.join('\n'))).toEqual({ needs_owner: list })
  })

  it('keeps a search to the size asked for, and says how much of a line longer than the size is left', () => {
    expect(read(FILE, { search: 'of the file', maxChars: 1000 }).length).toBeLessThan(1200)
    expect(read(`${'y'.repeat(3000)}\nend`, { maxChars: 500 })).toBe(`[lines 1 to 1 of 2; read on with fromLine: 2]\n${'y'.repeat(500)}… [2500 more characters of this line]`)
  })

  it('of an answer that keeps its end, a size alone gives that much of the end', () => {
    const log = gitlabAnswer(FILE, { fromLine: null, search: null, fields: null, maxChars: 600 }, true)
    expect(log).toContain('[cut: the last 600 of')
    expect(log.endsWith('line 5000 of the file')).toBe(true)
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

  it('gives an empty answer as it is, however a part of it is asked for: none is an answer, not a wrong key', () => {
    for (const [none, text] of [[[], '[]'], ['[]\n', '[]'], [{}, '{}'], ['null', 'null']] as const) {
      expect(read(none, { fields: ['id', 'status'] })).toBe(text)
      expect(read(none, { fields: ['id', 'status'], maxChars: 4000 })).toBe(`[lines 1 to 1 of 1]\n${text}`)
      expect(read(none, { fields: ['id'], search: 'main' })).toBe('[no line of 1 holds "main"]')
    }
    expect(read([], { maxChars: 4000 })).toBe('[lines 1 to 1 of 1]\n[]')
    expect(() => read(['a', 'b'], { fields: ['id'] })).toThrow('It is a list of plain values')
  })

  it('searches a list entry by entry, after the keys were picked', () => {
    const jobs = [{ id: 1, name: 'lint', user: 'long' }, { id: 2, name: 'cypress 4', user: 'long' }]
    expect(read(jobs, { fields: ['id', 'name'], search: 'cypress' })).toContain('2: {"id":2,"name":"cypress 4"}')
  })
})

describe('what an answer never shows', () => {
  it("hides a project's runner token and mirror address, and the values of CI variables, wherever they stand", () => {
    const project = { id: 7, default_branch: 'main', runners_token: 'GR1348941abc', import_url: 'https://bot:pw@example.com/a.git' }
    const read = { projects: [project], variables: [{ key: 'KEY', value: 'v' }] }
    expect(hideSecrets(read)).toEqual({
      projects: [{ id: 7, default_branch: 'main', runners_token: '(hidden)', import_url: '(hidden)' }],
      variables: [{ key: 'KEY', value: '(hidden)' }],
    })
  })
  it('leaves an empty one as it is, so "not a mirror" can still be read', () => {
    expect(hideSecrets({ import_url: null, name: 'p' })).toEqual({ import_url: null, name: 'p' })
  })
})
