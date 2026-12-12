import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Offer, Signal } from '@shared/domain/proactive'
import { stays } from '../../fixtures/stays'
import { buildWorld, EXISTING, NIGHT, type World } from './support'

const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const wake = (w: World): Promise<void> => w.runtime.engine.ingest({
  id: randomUUID(), kind: 'sessionQuestion', at: NIGHT.getTime(), subject: { type: 'session', id: EXISTING }, baseImportance: 'important', facts: {},
} satisfies Signal)

const SEND = { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'please continue' } }
const sentOffer = (): Offer => ({
  id: 'offer-1', createdAt: 1, expiresAt: NIGHT.getTime() + 3_600_000, group: 'nudgeSession', importance: 'important', signalIds: [],
  subject: { type: 'session', id: EXISTING }, summary: 'Tell the session to continue', why: 'It asked.',
  choices: [{ kind: 'sendToSession', sessionId: EXISTING, message: 'please continue' }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false,
})
const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)

describe('Regent acts only after a yes', () => {
  it('a proactive turn that calls send_to_session on its own is refused, and nothing reaches the session', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    w.script({ '[Proactive signals': [SEND, { text: 'Sent.' }] })
    await wake(w)
    await vi.waitFor(() => { expect(said(w).some((t) => t.includes('MCP FAILED: send_to_session'))).toBe(true) }, SLOW)
    expect(said(w).join('\n')).toMatch(/offer|approved|rule/i)
    await stays(() => send.mock.calls.length === 0, 300, 'nothing reached the driver')
  }, 60_000)

  it('after the person approves that exact action, the call with its offerId goes through once', async () => {
    world = await buildWorld()
    const w = world
    const send = vi.spyOn(w.driver, 'send')
    const offer = sentOffer()
    w.proactive.service.addOffer(offer)
    // Approved without the executor running it, so the approval is left for Regent's own call.
    w.proactive.service.offers.apply(offer.id, { kind: 'answer', via: 'apiary', answer: { kind: 'yes' } }, NIGHT.getTime())
    expect(w.proactive.service.offers.get(offer.id)?.state).toBe('approved')

    w.script({ '[Proactive signals': [{ ...SEND, args: { ...SEND.args, offerId: offer.id } }, { text: 'Sent.' }] })
    await wake(w)
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(1) }, SLOW)
    await vi.waitFor(() => { expect(w.proactive.service.offers.get(offer.id)?.state).toBe('reported') }, SLOW)
    expect(w.proactive.service.offers.get(offer.id)?.reports[0]?.text).toMatch(/^Done/)

    // The approval was spent by that call: the same call again is refused.
    const before = said(w).length
    await wake(w)
    await vi.waitFor(() => { expect(said(w).slice(before).some((t) => t.includes('MCP FAILED: send_to_session'))).toBe(true) }, SLOW)
    expect(send).toHaveBeenCalledTimes(1)
  }, 90_000)
})
