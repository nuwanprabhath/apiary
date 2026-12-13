import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LearnedRule, Offer } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { gateAndConsume } from '../../../src/main/proactive/gateKeeper'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const retry = { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 } as const
const offer = (): Offer => ({
  id: 'o1', createdAt: 0, expiresAt: 1e12, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 7 },
  summary: '', why: '', choices: [retry], state: 'approved', chosen: 0, answers: [], reports: [], autonomous: false,
})
const ctx = { routineAllowsInvestigate: false, now: 0 }
const call = { action: retry, offerId: 'o1', origin: 'proactive' } as const

function build() {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-keeper-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const service = new ProactiveService({ store, settings: () => PROACTIVE_DEFAULTS, saveSettings: () => {}, now: () => 5, emit: () => {}, agentToken: { set: async () => {}, clear: () => {}, isSet: () => false } })
  service.addOffer(offer())
  return service
}
afterEach(() => { vi.useRealTimers() })

describe('gateAndConsume', () => {
  it('spends the approval: the second call with the same offer is refused', () => {
    const service = build()
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toEqual({ ok: true, offerId: 'o1' })
    expect(service.offers.get('o1')?.state).toBe('delegated')
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toMatchObject({ ok: false })
  })
  it('refuses while the executor holds the offer (delegated)', () => {
    const service = build()
    service.apply('o1', { kind: 'delegated' })
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx).ok).toBe(false)
  })
  it('counts the approval as spent only when the transition changed the offer', () => {
    const service = build()
    const spent: Offer = { ...offer(), state: 'delegated' }
    vi.spyOn(service.offers, 'get').mockReturnValue(spent)
    vi.spyOn(service, 'apply').mockReturnValue({ found: true, offer: spent, effect: 'none' })
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toMatchObject({ ok: false, why: 'This offer was already used.' })
  })
  it('a rule-allowed call spends no offer', () => {
    const service = build()
    const rule: LearnedRule = { id: 'r', group: 'ciWrite', mode: 'act', scope: {}, source: 'user', createdAt: 0, evidence: { offerIds: [], actionIds: [] } }
    expect(gateAndConsume({ ...call, offerId: null }, service, [rule], PROACTIVE_DEFAULTS.groups, ctx)).toEqual({ ok: true, offerId: null })
  })
  it('a reactive call consumes nothing', () => {
    const service = build()
    expect(gateAndConsume({ ...call, origin: 'user' }, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toEqual({ ok: true, offerId: null })
    expect(service.offers.get('o1')?.state).toBe('approved')
  })
})
