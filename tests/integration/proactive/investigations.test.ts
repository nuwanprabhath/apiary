import { afterEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { Offer } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { buildWorld, EXISTING, NIGHT, type World } from './support'

const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const investigate = (w: World, id: string): Offer => ({
  id, createdAt: 1, expiresAt: NIGHT.getTime() + 3_600_000, group: 'startWork', importance: 'important', signalIds: [],
  subject: { type: 'session', id: EXISTING }, summary: 'Look into the failure', why: 'It failed.',
  choices: [{ kind: 'startSession', folderId: w.driver.folders()[0]?.id ?? '', message: 'look into it', investigate: true }],
  state: 'offered', chosen: null, answers: [], reports: [], autonomous: false,
})
const approved = (w: World, id: string): string => {
  w.proactive.service.addOffer(investigate(w, id))
  w.proactive.service.offers.apply(id, { kind: 'answer', via: 'apiary', answer: { kind: 'yes' } }, NIGHT.getTime())
  return id
}
const marked = (w: World): string[] => w.proactive.store.read().investigations.map((i) => i.sessionId)

describe('an approved investigate offer', () => {
  it('starts a read-only investigation through the runtime\'s runner and frees the executor\'s slot when the session ends', async () => {
    world = await buildWorld()
    const w = world
    w.settings.patch({ proactive: { ...PROACTIVE_DEFAULTS, enabled: true, shadow: false, maxInvestigations: 1 } })

    const first = await w.runtime.executor.executeOutcome(approved(w, 'offer-a'))
    expect(first.ran).toBe(true)
    const started = marked(w)[0] ?? ''
    expect(started).not.toBe('')
    expect(await w.proactive.investigations.launchPolicy(started)).not.toBeNull()

    const refused = await w.runtime.executor.executeOutcome(approved(w, 'offer-b'))
    expect(refused.ran).toBe(false)
    expect(refused.text).toMatch(/Already 1 investigations/)

    const freed: string[] = []
    w.proactive.investigations.onSlotFree((offerId) => { freed.push(offerId) })
    await w.chat.stop(asSessionId(started))
    await vi.waitFor(() => { expect(freed).toEqual(['offer-a']) }, SLOW)

    const second = await w.runtime.executor.executeOutcome(approved(w, 'offer-c'))
    expect(second.ran).toBe(true)
    expect(w.proactive.investigations.isInvestigation(started)).toBe(true)
    expect(await w.proactive.investigations.launchPolicy(started)).not.toBeNull()
  }, 90_000)
})
