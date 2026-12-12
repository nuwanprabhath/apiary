import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LearnedRule, Offer } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { makeUndo } from '../../../src/main/app/proactiveUndo'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { anOffer } from './offerFixture'

const RULE: LearnedRule = {
  id: 'r1', group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, source: 'user', createdAt: 1, evidence: { offerIds: [], actionIds: [] },
}

function build(offer: Offer, job: { id: number; status: string } | null, rules: LearnedRule[] = [RULE]) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-undo-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  let settings: ProactiveSettings = { ...PROACTIVE_DEFAULTS, rules }
  const cancelled: number[] = []
  const service = new ProactiveService({
    store, settings: () => settings, saveSettings: (s) => { settings = s }, now: () => 50, emit: () => {},
    agentToken: { set: async () => {}, clear: () => {}, isSet: () => false },
  })
  service.addOffer(offer)
  service.onUndo(makeUndo({
    offer: (id) => service.offers.get(id), settings: () => settings, saveSettings: (s) => { settings = s },
    job: async () => job, cancelJob: async (_p, id) => { cancelled.push(id); return '' },
  }))
  store.update((d) => ({ ...d, activity: [{ id: 'e1', at: 1, kind: 'autonomous', text: 'Retried job 7', offerId: offer.id, undoable: true }] }))
  return { service, store, cancelled, settings: () => settings }
}

afterEach(() => { vi.useRealTimers() })

const ran = (over: Partial<Offer> = {}): Offer => anOffer({ state: 'reported', chosen: 0, autonomous: true, ...over })

describe('undoing an autonomous action', () => {
  it('cancels a retried job that still runs and sets the rule to ask', async () => {
    const t = build(ran(), { id: 99, status: 'running' })
    const said = await t.service.undo('e1')
    expect(t.cancelled).toEqual([99])
    expect(t.settings().rules[0]?.mode).toBe('ask')
    expect(said).toMatch(/Cancelled/)
  })

  it('says a sent message cannot be unsent and still sets the group to ask when no rule allowed it', async () => {
    const sent = ran({ group: 'nudgeSession', choices: [{ kind: 'sendToSession', sessionId: 's1', message: 'hi' }] })
    const t = build(sent, null, [])
    const said = await t.service.undo('e1')
    expect(said).toMatch(/cannot be unsent/)
    expect(t.settings().groups.nudgeSession).toBe('ask')
    expect(t.cancelled).toEqual([])
  })

  it('is then not undoable', async () => {
    const t = build(ran(), { id: 99, status: 'success' })
    await t.service.undo('e1')
    expect(t.store.read().activity[0]?.undoable).toBe(false)
    expect(await t.service.undo('e1')).toMatch(/nothing to undo/i)
    expect(t.cancelled).toEqual([])
  })
})
