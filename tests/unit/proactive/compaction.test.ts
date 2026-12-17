import { describe, expect, it } from 'vitest'
import type { ActionEvent, Offer } from '@shared/domain/proactive'
import { compact } from '../../../src/main/proactive/compaction'
import type { ActionData, ProactiveData } from '../../../src/main/proactive/proactiveStore'

const DAY = 86_400_000
const NOW = 100 * DAY
const offer = (n: number, ageDays: number, state: Offer['state'] = 'reported'): Offer => ({
  id: `o${String(n)}`, createdAt: NOW - ageDays * DAY, expiresAt: NOW, group: 'ciWrite', importance: 'minor', signalIds: [],
  subject: { type: 'job', project: 'g/p', id: n }, summary: 'summary text', why: 'because', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: n }],
  state, chosen: 0, answers: [], reports: [], autonomous: false,
})
const event = (n: number, ageDays: number): ActionEvent => ({ id: `a${String(n)}`, at: NOW - ageDays * DAY, kind: 'jobRetried', subject: { type: 'job', project: 'g/p', id: n } })
const empty = (): ProactiveData => ({ offers: [], evidence: [], goals: [], checkBacks: [], activity: [], routineRuns: {}, agentToken: null, investigations: [], seenSignals: {} })

describe('compaction', () => {
  it('keeps actions of the last 30 days, at most 2000', () => {
    const a: ActionData = { events: [event(1, 40), ...Array.from({ length: 2500 }, (_, i) => event(i + 10, 1))] }
    compact(empty(), a, NOW, 30)
    expect(a.events).toHaveLength(2000)
    expect(a.events.some((e) => e.id === 'a1')).toBe(false)
  })
  it('retentionDays cuts the action log shorter', () => {
    const a: ActionData = { events: [event(1, 10), event(2, 3)] }
    compact(empty(), a, NOW, 7)
    expect(a.events.map((e) => e.id)).toEqual(['a2'])
  })
  it('an old final offer shrinks to evidence without text', () => {
    const d = empty()
    d.offers = [offer(1, 20), offer(2, 20, 'offered'), offer(3, 5)]
    compact(d, { events: [] }, NOW, 30)
    expect(d.offers.map((o) => o.id)).toEqual(['o2', 'o3'])
    expect(d.evidence).toHaveLength(1)
    expect(d.evidence[0]).toMatchObject({ id: 'o1', group: 'ciWrite', outcome: 'approved' })
    expect(JSON.stringify(d.evidence)).not.toMatch(/summary text|because/)
  })
  it('drops evidence and closed goals older than 30 days', () => {
    const d = empty()
    d.evidence = [{ id: 'old', at: NOW - 31 * DAY, group: 'ciWrite', scopeKey: 'k', outcome: 'approved' }, { id: 'new', at: NOW - DAY, group: 'ciWrite', scopeKey: 'k', outcome: 'approved' }]
    d.goals = [
      { id: 'g1', title: 't', status: 'done', createdAt: 0, closedAt: NOW - 31 * DAY, sources: [], watching: [] },
      { id: 'g2', title: 't', status: 'confirmed', createdAt: 0, sources: [], watching: [] },
    ]
    compact(d, { events: [] }, NOW, 30)
    expect(d.evidence.map((e) => e.id)).toEqual(['new'])
    expect(d.goals.map((g) => g.id)).toEqual(['g2'])
  })
  it('a big store stays under 1 MB', () => {
    const d = empty()
    d.offers = Array.from({ length: 1000 }, (_, i) => offer(i, i % 2 === 0 ? 20 : 1))
    const a: ActionData = { events: Array.from({ length: 2000 }, (_, i) => event(i, 1)) }
    compact(d, a, NOW, 30)
    expect(JSON.stringify(d).length).toBeLessThan(1_000_000)
    expect(JSON.stringify(a).length).toBeLessThan(1_000_000)
  })
})
