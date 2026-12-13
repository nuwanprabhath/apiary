import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OfferAction } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { proactiveControl } from '../../../src/main/app/proactiveControl'
import { AgentToken } from '../../../src/main/proactive/agentToken'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { anOffer } from './offerFixture'

const RETRY: OfferAction = { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }

function build(settings: Partial<ProactiveSettings>, stale: string | null = null) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'pcontrol-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const merged: ProactiveSettings = { ...PROACTIVE_DEFAULTS, enabled: true, shadow: false, ...settings }
  const service = new ProactiveService({ store, settings: () => merged, saveSettings: () => {}, now: () => 1, emit: () => {}, agentToken: new AgentToken(store, { available: async () => false, encrypt: async (t) => t, decrypt: async (e) => ({ text: e, stale: false }) }) })
  const release = vi.fn()
  const control = proactiveControl({
    service, settings: () => merged, goals: {} as never, checkBacks: { add: (at, about) => ({ id: 'c', at, about }) },
    engine: { offered: () => {}, currentRoutine: () => null, brief: async () => {} },
    queue: { agentGet: async () => null, ciJob: async () => '', job: async () => null },
    executor: { reserve: () => ({ release }), preflight: async () => stale },
    askCard: async () => 'deny', now: () => 1,
  })
  return { service, control, release }
}
afterEach(() => { vi.useRealTimers() })

describe('a write an approved offer allowed', () => {
  it('moves the offer to superseded with the reason when the pre-flight finds it stale', async () => {
    const { service, control, release } = build({ groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'ask' } }, 'The job already passed.')
    service.addOffer(anOffer({ state: 'approved', chosen: 0 }))
    const verdict = control.gate({ action: RETRY, offerId: 'o1', origin: 'proactive' })
    expect(verdict.ok).toBe(true)
    expect(service.offers.get('o1')?.state).toBe('delegated')
    const held = await control.guard(RETRY, 'o1')
    expect(held).toEqual({ ok: false, why: 'The job already passed.', settled: true })
    expect(service.offers.get('o1')).toMatchObject({ state: 'superseded', reports: [{ text: 'The job already passed.' }] })
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('leaves a call no offer covered with nothing to settle', async () => {
    const { control } = build({}, 'The job already passed.')
    expect(await control.guard(RETRY, null)).toEqual({ ok: false, why: 'The job already passed.', settled: false })
  })
})

describe('shadow mode', () => {
  const noted = (service: ProactiveService): number => service.state().activity.filter((a) => a.kind === 'shadow').length

  it('notes "Would have run" only for a call the gate would otherwise have allowed', () => {
    const refused = build({ shadow: true, groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'ask' } })
    const verdict = refused.control.gate({ action: RETRY, offerId: null, origin: 'proactive' })
    expect(verdict.ok).toBe(false)
    expect(verdict.ok === false && verdict.why).not.toMatch(/shadow/i)
    expect(noted(refused.service)).toBe(0)
  })

  it('notes it, and refuses with the shadow sentence, when a rule would have allowed the call', () => {
    const { service, control } = build({ shadow: true, groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'act' } })
    const verdict = control.gate({ action: RETRY, offerId: null, origin: 'proactive' })
    expect(verdict.ok === false && verdict.why).toMatch(/shadow mode is on/i)
    expect(noted(service)).toBe(1)
  })
})
