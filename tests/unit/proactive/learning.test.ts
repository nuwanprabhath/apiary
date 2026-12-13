import { describe, expect, it } from 'vitest'
import type { ActionEvent, Offer, OfferEvidence } from '@shared/domain/proactive'
import { backOff, learnedOutcome, suggest } from '../../../src/main/proactive/learning'

const DAY = 86_400_000
const ev = (n: number, outcome: OfferEvidence['outcome'] = 'approved'): OfferEvidence => ({ id: `e${String(n)}`, at: n * DAY, group: 'ciWrite', scopeKey: 'ciWrite|g/p|offlineFlake', outcome })

describe('rule suggestion', () => {
  it('three approvals of one scope in 30 days, no decline, suggest one act rule', () => {
    const s = suggest({ evidence: [ev(1), ev(5), ev(9)], offers: [], actions: [], rules: [], now: 10 * DAY })
    expect(s).toHaveLength(1)
    expect(s[0]?.rule).toMatchObject({ group: 'ciWrite', mode: 'act', scope: { project: 'g/p', failureKind: 'offlineFlake' } })
    expect(s[0]?.question).toMatch(/without asking/)
  })
  it('never suggests a rule for sessions or investigations, which no scope narrows', () => {
    for (const group of ['nudgeSession', 'startWork', 'investigate'] as const) {
      const e = [1, 5, 9].map((n) => ({ ...ev(n), group, scopeKey: `${group}|g/p|` }))
      expect(suggest({ evidence: e, offers: [], actions: [], rules: [], now: 10 * DAY })).toEqual([])
    }
  })
  it('never suggests a CI rule with no project', () => {
    const e = [1, 5, 9].map((n) => ({ ...ev(n), scopeKey: 'ciWrite||timeout' }))
    expect(suggest({ evidence: e, offers: [], actions: [], rules: [], now: 10 * DAY })).toEqual([])
  })
  it('an approved offer whose run failed, or that was superseded, is not counted as an approval', () => {
    const base = { createdAt: 0, expiresAt: 1, group: 'ciWrite' as const, importance: 'minor' as const, signalIds: [], subject: { type: 'job' as const, project: 'g/p', id: 1 }, summary: '', why: 'offline', choices: [{ kind: 'ciJob' as const, op: 'retry' as const, project: 'g/p', jobId: 1 }], chosen: 0, answers: [], autonomous: false }
    const failed = (n: number): Offer => ({ ...base, id: `f${String(n)}`, createdAt: n * DAY, state: 'reported', reports: [{ at: n * DAY, text: 'Failed: glab exploded' }] })
    const stale = (n: number): Offer => ({ ...base, id: `s${String(n)}`, createdAt: n * DAY, state: 'superseded', reports: [{ at: n * DAY, text: 'The job is gone.' }] })
    expect(suggest({ evidence: [], offers: [failed(1), failed(2), stale(3)], actions: [], rules: [], now: 10 * DAY })).toEqual([])
    expect(learnedOutcome(failed(1))).not.toBe('approved')
    const ran: Offer = { ...failed(1), reports: [{ at: DAY, text: 'Retried.' }] }
    expect(learnedOutcome(ran)).toBe('approved')
  })
  it('an offer a cap refused, or whose check or call could not act, is no approval: three of them suggest nothing', () => {
    const base = { group: 'ciWrite' as const, importance: 'minor' as const, signalIds: [], subject: { type: 'job' as const, project: 'g/p', id: 1 }, summary: '', why: 'offline', choices: [{ kind: 'ciJob' as const, op: 'retry' as const, project: 'g/p', jobId: 1 }], chosen: 0, answers: [], autonomous: false }
    const refused = (n: number, text: string): Offer => ({ ...base, id: `c${String(n)}`, createdAt: n * DAY, expiresAt: n * DAY + 1, state: 'reported', reports: [{ at: n * DAY, text }] })
    const offers = [
      refused(1, 'Could not act: This job was already retried once.'),
      refused(2, 'Could not act: The check before acting failed: GitLab answered 502'),
      refused(3, 'Could not act: retry job 1 on g/p: forbidden'),
    ]
    for (const o of offers) expect(learnedOutcome(o)).toBe('withdrawn')
    expect(suggest({ evidence: [], offers, actions: [], rules: [], now: 10 * DAY })).toEqual([])
  })
  it('a decline in the window blocks it', () => {
    expect(suggest({ evidence: [ev(1), ev(5, 'declined'), ev(9), ev(9.5)], offers: [], actions: [], rules: [], now: 10 * DAY })).toEqual([])
  })
  it('approvals older than 30 days do not count', () => {
    expect(suggest({ evidence: [ev(1), ev(2), ev(40)], offers: [], actions: [], rules: [], now: 41 * DAY })).toEqual([])
  })
  it('the user doing it themselves on four days suggests it too', () => {
    const acts: ActionEvent[] = [1, 2, 3, 4].map((d) => ({ id: `a${String(d)}`, at: d * DAY + 7 * 3_600_000, kind: 'jobRetried', subject: { type: 'job', project: 'g/p', id: d }, label: 'offlineFlake' }))
    expect(suggest({ evidence: [], offers: [], actions: acts, rules: [], now: 5 * DAY })).toHaveLength(1)
  })
  it('an existing rule for the scope suppresses the suggestion', () => {
    const rule = { id: 'r', group: 'ciWrite' as const, mode: 'act' as const, scope: { project: 'g/p', failureKind: 'offlineFlake' as const }, source: 'user' as const, createdAt: 0, evidence: { offerIds: [], actionIds: [] } }
    expect(suggest({ evidence: [ev(1), ev(5), ev(9)], offers: [], actions: [], rules: [rule], now: 10 * DAY })).toEqual([])
  })
  it('a decline a rule would have allowed turns the rule back to ask, with a note', () => {
    const rule = { id: 'r', group: 'ciWrite' as const, mode: 'act' as const, scope: { project: 'g/p' }, source: 'suggested' as const, createdAt: 0, evidence: { offerIds: [], actionIds: [] } }
    const declined = { id: 'o', createdAt: 0, expiresAt: 1, group: 'ciWrite' as const, importance: 'minor' as const, signalIds: [], subject: { type: 'job' as const, project: 'g/p', id: 1 }, summary: '', why: '', choices: [{ kind: 'ciJob' as const, op: 'retry' as const, project: 'g/p', jobId: 1 }], state: 'declined' as const, chosen: null, answers: [], reports: [], autonomous: false }
    const r = backOff([rule], declined)
    expect(r.rules[0]?.mode).toBe('ask')
    expect(r.note).toMatch(/ask again/)
  })
})
