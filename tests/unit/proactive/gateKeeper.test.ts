import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Offer } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { gateAndConsume } from '../../../src/main/proactive/gateKeeper'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const retry = { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 } as const
const offer = (): Offer => ({
  id: 'o1', createdAt: 0, expiresAt: 1e12, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 7 },
  summary: '', why: '', choices: [retry], state: 'approved', chosen: 0, answers: [], reports: [], autonomous: false,
})
const ctx = { routineAllowsInvestigate: false }
const call = { action: retry, offerId: 'o1', origin: 'proactive' } as const

function build() {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-keeper-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const service = new ProactiveService({ store, settings: () => PROACTIVE_DEFAULTS, saveSettings: () => {}, now: () => 5, emit: () => {} })
  service.addOffer(offer())
  return service
}
afterEach(() => { vi.useRealTimers() })

describe('gateAndConsume', () => {
  it('spends the approval: the second call with the same offer is refused', () => {
    const service = build()
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toEqual({ ok: true })
    expect(service.offers.get('o1')?.state).toBe('delegated')
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toMatchObject({ ok: false })
  })
  it('refuses while the executor holds the offer (delegated)', () => {
    const service = build()
    service.apply('o1', { kind: 'delegated' })
    expect(gateAndConsume(call, service, [], PROACTIVE_DEFAULTS.groups, ctx).ok).toBe(false)
  })
  it('a reactive call consumes nothing', () => {
    const service = build()
    expect(gateAndConsume({ ...call, origin: 'user' }, service, [], PROACTIVE_DEFAULTS.groups, ctx)).toEqual({ ok: true })
    expect(service.offers.get('o1')?.state).toBe('approved')
  })
})
