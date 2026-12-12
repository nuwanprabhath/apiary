import { describe, expect, it, vi } from 'vitest'
import { scanHistory, type HistoryRequest as OneShotRequest, type HistoryScanDeps } from '../../../src/main/proactive/historyScan'

const topic = (summary: string) => ({ id: 't', title: 'T', summary, keywords: [], refs: [], startLine: 1, endLine: 2 })

function setup(answer: unknown, over: Partial<HistoryScanDeps> = {}) {
  const prompts: OneShotRequest[] = []
  const run = vi.fn(async (req: OneShotRequest) => { prompts.push(req); return JSON.stringify({ structured_output: answer }) })
  const deps: HistoryScanDeps = {
    allows: () => true,
    sessions: () => [
      { sessionId: 'old', lastActive: 1 },
      { sessionId: 'new', lastActive: 9 },
    ],
    knowledge: { topics: async (id) => [topic(`summary of ${String(id)}`)] },
    runner: { run },
    model: 'haiku',
    now: () => 10,
    newId: (() => { let n = 0; return () => `h${String(++n)}` })(),
    ...over,
  }
  return { deps, prompts, run }
}

describe('scanHistory', () => {
  it('sends topic summaries only, newest first', async () => {
    const { deps, prompts } = setup({ suggestions: [] })
    await scanHistory(deps)
    const text = prompts[0]?.prompt ?? ''
    expect(text.indexOf('summary of new')).toBeGreaterThan(-1)
    expect(text.indexOf('summary of new')).toBeLessThan(text.indexOf('summary of old'))
    expect(text).toContain('<<<UNTRUSTED')
  })

  it('keeps the prompt under 40,000 characters', async () => {
    const big = 'x'.repeat(500)
    const { deps, prompts } = setup({ suggestions: [] }, {
      sessions: () => Array.from({ length: 400 }, (_, i) => ({ sessionId: `s${String(i)}`, lastActive: i })),
      knowledge: { topics: async () => [topic(big)] },
    })
    await scanHistory(deps)
    expect((prompts[0]?.prompt ?? '').length).toBeLessThanOrEqual(40_000)
  })

  it('validates the answer: bad entries dropped, sessions named, unknown sessions removed', async () => {
    const { deps } = setup({
      suggestions: [
        { kind: 'rule', text: 'Retry timeouts', sessions: ['new', 'ghost'], rule: { group: 'ciWrite', mode: 'act', scope: { failureKind: 'timeout', bogus: 1 } } },
        { kind: 'routine', text: 'Check the nightly', sessions: ['old'], routine: { name: 'Nightly', days: [1, 2], time: '08:30', instructions: 'Look', allowsInvestigate: false } },
        { kind: 'rule', text: 'no sessions', sessions: [], rule: { group: 'ciWrite', mode: 'act', scope: {} } },
        { kind: 'rule', text: 'bad group', sessions: ['new'], rule: { group: 'nope', mode: 'act', scope: {} } },
        { kind: 'routine', text: 'bad time', sessions: ['new'], routine: { name: 'x', days: [1], time: '25:99', instructions: '', allowsInvestigate: false } },
        'junk',
      ],
    })
    const out = await scanHistory(deps)
    expect(out.map((s) => s.text)).toEqual(['Retry timeouts', 'Check the nightly'])
    expect(out[0]?.sessions).toEqual(['new'])
    expect(out[0]?.rule?.scope).toEqual({ failureKind: 'timeout' })
    expect(out[1]?.routine).toMatchObject({ name: 'Nightly', enabled: false, time: '08:30' })
    expect(new Set(out.map((s) => s.id)).size).toBe(2)
  })

  it('refuses without the digest consent, naming it, and does not call the model', async () => {
    const { deps, run } = setup({ suggestions: [] }, { allows: () => false })
    await expect(scanHistory(deps)).rejects.toThrow(/background digest/i)
    expect(run).not.toHaveBeenCalled()
  })
})
