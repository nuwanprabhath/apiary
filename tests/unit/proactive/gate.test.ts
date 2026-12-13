import { describe, expect, it } from 'vitest'
import type { LearnedRule, Offer } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { allows } from '../../../src/main/proactive/gate'

const retry = { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 } as const
const offer = (state: Offer['state'], chosen: number | null = 0): Offer => ({
  id: 'o1', createdAt: 0, expiresAt: 1e12, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 7 },
  summary: '', why: '', choices: [retry], state, chosen, answers: [], reports: [], autonomous: false,
})
const rule: LearnedRule = { id: 'r1', group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, source: 'suggested', createdAt: 0, evidence: { offerIds: [], actionIds: [] } }
const ctx = { routineAllowsInvestigate: false, now: 0 }
const modes = PROACTIVE_DEFAULTS.groups

describe('act only after yes', () => {
  it('a proactive call with no offer and no rule is refused, naming offer', () => {
    const r = allows({ action: retry, offerId: null, origin: 'proactive' }, [], [], modes, ctx)
    expect(r).toMatchObject({ ok: false })
    expect(!r.ok && r.why).toMatch(/offer/)
  })
  it('an approved offer whose chosen action matches allows it', () => {
    expect(allows({ action: retry, offerId: 'o1', origin: 'proactive' }, [offer('approved')], [], modes, ctx)).toMatchObject({ ok: true, via: 'offer' })
  })
  it('an offer that is only offered, or a different action, is refused', () => {
    expect(allows({ action: retry, offerId: 'o1', origin: 'proactive' }, [offer('offered', null)], [], modes, ctx).ok).toBe(false)
    expect(allows({ action: { ...retry, jobId: 8 }, offerId: 'o1', origin: 'proactive' }, [offer('approved')], [], modes, ctx).ok).toBe(false)
  })
  it('an act rule in scope allows it; out of scope does not', () => {
    expect(allows({ action: retry, offerId: null, origin: 'proactive' }, [], [rule], modes, ctx)).toMatchObject({ ok: true, via: 'rule' })
    expect(allows({ action: { ...retry, project: 'g/other' }, offerId: null, origin: 'proactive' }, [], [rule], modes, ctx).ok).toBe(false)
  })
  it('a group set to off refuses even with a rule', () => {
    expect(allows({ action: retry, offerId: null, origin: 'proactive' }, [], [rule], { ...modes, ciWrite: 'off' }, ctx).ok).toBe(false)
  })
  it('a reactive call passes the gate (ci_job still shows its card)', () => {
    expect(allows({ action: retry, offerId: null, origin: 'user' }, [], [], modes, ctx)).toMatchObject({ ok: true, via: 'reactive' })
  })
  it('only user and slack turns pass ungated; cycle, note and own are gated', () => {
    expect(allows({ action: retry, offerId: null, origin: 'slack' }, [], [], modes, ctx)).toMatchObject({ ok: true, via: 'reactive' })
    for (const origin of ['cycle', 'note', 'own'] as const) {
      expect(allows({ action: retry, offerId: null, origin }, [], [], modes, ctx).ok).toBe(false)
    }
  })
  it('a delegated offer no longer allows the action (single use)', () => {
    expect(allows({ action: retry, offerId: 'o1', origin: 'proactive' }, [offer('delegated')], [], modes, ctx).ok).toBe(false)
  })
  it('a rule scoped by job pattern or failure kind never allows a direct call', () => {
    expect(allows({ action: retry, offerId: null, origin: 'proactive' }, [], [{ ...rule, scope: { project: 'g/p', jobPattern: 'e2e' } }], modes, ctx).ok).toBe(false)
    expect(allows({ action: retry, offerId: null, origin: 'proactive' }, [], [{ ...rule, scope: { failureKind: 'timeout' } }], modes, ctx).ok).toBe(false)
  })
  it('a rule scoped to a schedule never allows a direct call', () => {
    expect(allows({ action: retry, offerId: null, origin: 'proactive' }, [], [{ ...rule, scope: { project: 'g/p', scheduleId: 1 } }], modes, ctx).ok).toBe(false)
  })
  it('a start must carry the offer\'s worktree, compared by name and branch', () => {
    const wt = { name: 'w', branch: 'b' }
    const base = { kind: 'startSession', folderId: 'f', message: 'm', investigate: false } as const
    const o = (a: Offer['choices'][number]): Offer => ({ ...offer('approved'), choices: [a] })
    const call = (a: Offer['choices'][number]) => allows({ action: a, offerId: 'o1', origin: 'proactive' }, [o(base)], [], modes, ctx).ok
    expect(call(base)).toBe(true)
    expect(call({ ...base, worktree: wt })).toBe(false)
    expect(allows({ action: base, offerId: 'o1', origin: 'proactive' }, [o({ ...base, worktree: wt })], [], modes, ctx).ok).toBe(false)
    expect(allows({ action: { ...base, worktree: { ...wt } }, offerId: 'o1', origin: 'proactive' }, [o({ ...base, worktree: wt })], [], modes, ctx).ok).toBe(true)
    expect(allows({ action: { ...base, worktree: { name: 'w', branch: 'x' } }, offerId: 'o1', origin: 'proactive' }, [o({ ...base, worktree: wt })], [], modes, ctx).ok).toBe(false)
  })
  it('compares fields, so key order does not matter', () => {
    const reordered = { jobId: 7, project: 'g/p', op: 'retry', kind: 'ciJob' } as const
    expect(allows({ action: reordered, offerId: 'o1', origin: 'proactive' }, [offer('approved')], [], modes, ctx)).toMatchObject({ ok: true, via: 'offer' })
  })
  it('investigate acts inside a routine that allows it', () => {
    const start = { kind: 'startSession', folderId: 'f', message: 'look', investigate: true } as const
    expect(allows({ action: start, offerId: null, origin: 'proactive' }, [], [], modes, { routineAllowsInvestigate: true, now: 0 })).toMatchObject({ ok: true, via: 'rule' })
    expect(allows({ action: start, offerId: null, origin: 'proactive' }, [], [], modes, ctx).ok).toBe(false)
  })
  it('an approval is refused once its offer is past expiresAt', () => {
    const late = { routineAllowsInvestigate: false, now: 1e12 + 1 }
    const r = allows({ action: retry, offerId: 'o1', origin: 'proactive' }, [offer('approved')], [], modes, late)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.why).toMatch(/expired/)
    expect(allows({ action: retry, offerId: 'o1', origin: 'proactive' }, [offer('approved')], [], modes, { ...late, now: 1e12 }).ok).toBe(true)
  })
})
