import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { Offer, Routine, Signal } from '@shared/domain/proactive'
import { INVESTIGATION_DISALLOWED } from '../../../src/main/proactive/investigations'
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

const ROUTINE: Routine = { id: 'invest', name: 'Invest', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: '23:59', instructions: 'Look into what failed.', allowsInvestigate: true }
const routineDue = (w: World): void => {
  w.runtime.engine.ingest({ id: randomUUID(), kind: 'routineDue', at: NIGHT.getTime(), subject: { type: 'routine', id: ROUTINE.id }, baseImportance: 'important', facts: {} } satisfies Signal)
}
const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)

describe('start_session with investigate: true from a proactive turn', () => {
  it('launches a restricted investigation, marked before launch, whose slot frees when the session ends', async () => {
    world = await buildWorld()
    const w = world
    // The person's own settings would skip every prompt: the investigation must not inherit that.
    writeFileSync(join(w.home, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))
    await w.proactive.agentToken.set('glpat-read-only')
    w.settings.patch({ proactive: { ...PROACTIVE_DEFAULTS, enabled: true, shadow: false, maxInvestigations: 1, routines: [ROUTINE] } })
    const folderId = w.driver.folders()[0]?.id ?? ''
    const start = vi.spyOn(w.driver, 'startSession')
    w.script({ '[Routine Invest': [{ mcp: 'start_session', args: { folderId, text: 'look into it', investigate: true } }, { text: 'Started.' }] })

    for (let round = 1; round <= 2; round++) {
      routineDue(w)
      await vi.waitFor(() => { expect(w.launches()).toHaveLength(round) }, SLOW)
      const line = w.launches()[round - 1] ?? ''
      for (const tool of INVESTIGATION_DISALLOWED) expect(line).toContain(tool)
      expect(line).toContain('--settings')
      expect(line).toContain('--permission-mode default')
      expect(line).toContain('TOKEN=glpat-read-only')
      expect(line).toMatch(/CWD=\S*-investigate-/)
      expect(start.mock.calls[round - 1]?.[3]).toMatchObject({ investigate: true })
      const id = w.proactive.store.read().investigations[round - 1]?.sessionId ?? ''
      expect(await w.proactive.investigations.launchPolicy(id)).not.toBeNull()
      // The session ends: its slot is free again, so the next round (one past the cap of 1) still starts.
      await vi.waitFor(() => { expect(said(w).filter((t) => t === 'Started.')).toHaveLength(round) }, SLOW)
      await w.chat.stop(asSessionId(id))
      await vi.waitFor(() => { expect(w.proactive.store.read().investigations[round - 1]?.endedAt).toBeDefined() }, SLOW)
    }
    expect(said(w).join('\n')).not.toMatch(/MCP FAILED/)
  }, 120_000)
})
