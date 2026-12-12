import { describe, expect, it, vi } from 'vitest'
import { scanHistory, type HistoryRequest, type HistoryScanDeps } from '../../../src/main/proactive/historyScan'

function setup(over: Partial<HistoryScanDeps> = {}, answer: unknown = { suggestions: [] }) {
  const run = vi.fn(async (_req: HistoryRequest) => JSON.stringify({ structured_output: answer }))
  const deps: HistoryScanDeps = {
    allows: () => true,
    sessions: () => [{ sessionId: 'a', lastActive: 9 }, { sessionId: 'b', lastActive: 8 }],
    knowledge: { topics: async () => [{ title: 'T', summary: 's' }] },
    runner: { run },
    model: 'haiku',
    now: () => 10,
    newId: () => 'h1',
    ...over,
  }
  return { deps, run }
}

describe('a cancelled history scan sends nothing', () => {
  it('cancelled while topics are being read: the model is never called', async () => {
    let cancelled = false
    const { deps, run } = setup({
      knowledge: { topics: async () => { cancelled = true; return [{ title: 'T', summary: 's' }] } },
      cancelled: () => cancelled,
    })
    await expect(scanHistory(deps)).rejects.toThrow(/Cancelled/)
    expect(run).not.toHaveBeenCalled()
  })

  it('cancelled after the last session was read, just before the call: still never called', async () => {
    let reads = 0
    const { deps, run } = setup({ sessions: () => [{ sessionId: 'a', lastActive: 9 }], knowledge: { topics: async () => { reads += 1; return [{ title: 'T', summary: 's' }] } }, cancelled: () => reads > 0 })
    await expect(scanHistory(deps)).rejects.toThrow(/Cancelled/)
    expect(run).not.toHaveBeenCalled()
  })

  it('a rule whose only scope is scheduleId is not suggested', async () => {
    const { deps } = setup({}, {
      suggestions: [
        { kind: 'rule', text: 'by schedule', sessions: ['a'], rule: { group: 'ciWrite', mode: 'act', scope: { scheduleId: 12 } } },
        { kind: 'rule', text: 'by schedule and project', sessions: ['a'], rule: { group: 'ciWrite', mode: 'act', scope: { scheduleId: 12, project: 'g/p' } } },
      ],
    })
    expect((await scanHistory(deps)).map((s) => s.text)).toEqual(['by schedule and project'])
  })
})
