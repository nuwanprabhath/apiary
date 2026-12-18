import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHECK_BACK_ABOUT_MAX, MAX_WATCHING } from '@shared/domain/proactive'
import { ESCALATION_DETAIL_MAX, ESCALATION_OPTION_MAX, ESCALATION_OPTIONS_MAX, ESCALATION_SUMMARY_MAX } from '@shared/domain/escalation'
import { createEscalationStore } from '../../../src/main/escalations/escalationStore'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { NOTE_KEY_MAX, NOTE_TEXT_MAX, ResidentSpace } from '../../../src/main/residents/residentSpace'
import { SettingsService } from '../../../src/main/settings/settingsService'
import { buildWorld, EXISTING, PROJECT, type World } from './support'

/**
 * What Regent keeps survives a restart, at the largest size its tools accept. Each record is
 * written through the real tool, then read back by a fresh store on the same file, as Apiary reads
 * it at start. A store that is stricter than its tool drops the record on load without a word: the
 * check-back store took 500 characters while its tool was raised to 1000.
 */
const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)
const x = (n: number): string => 'x'.repeat(n)
const inAnHour = (): string => new Date(Date.now() + 3_600_000).toISOString()

const KEEP = (): unknown[] => [
  { mcp: 'remind_me_at', args: { at: inAnHour(), about: x(CHECK_BACK_ABOUT_MAX) } },
  { mcp: 'track_goal', args: { title: x(200), watching: Array.from({ length: MAX_WATCHING }, (_, i) => ({ type: 'pipeline', project: PROJECT, id: i + 1 })) } },
  {
    mcp: 'offer',
    args: {
      group: 'nudgeSession', importance: 'urgent', subject: { type: 'session', id: EXISTING }, summary: x(200), why: x(600), signalIds: [],
      choices: [1, 2, 3].map(() => ({ kind: 'sendToSession', sessionId: EXISTING, message: x(8000) })),
    },
  },
  { mcp: 'note_put', args: { key: x(NOTE_KEY_MAX), text: x(NOTE_TEXT_MAX) } },
  { mcp: 'set_routine', args: { name: x(80), days: [1, 2, 3, 4, 5], time: '09:00', instructions: x(2000) } },
  { text: 'KEPT everything.' },
]

describe('what Regent keeps survives a restart', () => {
  it('a check-back, a goal, an offer, a note, a routine and an escalation, each at its largest, read back by fresh stores', async () => {
    world = await buildWorld()
    const w = world
    w.script({ KEEP: KEEP() })
    await w.residents.send('regent', 'KEEP these')
    await vi.waitFor(() => { expect(said(w).some((t) => t.startsWith('KEPT') || t.startsWith('MCP FAILED'))).toBe(true) }, SLOW)
    expect(said(w).filter((t) => t.startsWith('MCP FAILED'))).toEqual([])
    w.escalations.escalate({ sessionId: EXISTING, key: 'per-session-server-key' }, {
      kind: 'decision', urgency: 'high', summary: x(ESCALATION_SUMMARY_MAX), detail: x(ESCALATION_DETAIL_MAX),
      options: Array.from({ length: ESCALATION_OPTIONS_MAX }, () => x(ESCALATION_OPTION_MAX)), deadline: null, blocked: true,
    })
    w.proactive.store.flush()

    const again = new ProactiveStore({ main: join(w.home, 'proactive.json'), actions: join(w.home, 'proactive-actions.json') }).read()
    expect(again.checkBacks.map((c) => c.about.length)).toEqual([CHECK_BACK_ABOUT_MAX])
    expect(again.goals.map((g) => [g.title.length, g.watching.length])).toEqual([[200, MAX_WATCHING]])
    expect(again.offers.map((o) => [o.summary.length, o.why.length, o.choices.length])).toEqual([[200, 600, 3]])
    expect(Object.values(new ResidentSpace(join(w.home, 'residents'), 'regent').notes()).map((t) => t.length)).toEqual([NOTE_TEXT_MAX])
    expect(new SettingsService(join(w.home, 'settings.json')).get().proactive.routines.filter((r) => r.name === x(80)).map((r) => r.instructions.length)).toEqual([2000])
    expect(createEscalationStore(join(w.home, 'escalations.json')).load().escalations.map((e) => [e.summary.length, e.detail?.length, e.options.length])).toEqual([[ESCALATION_SUMMARY_MAX, ESCALATION_DETAIL_MAX, ESCALATION_OPTIONS_MAX]])
  }, 60_000)
})
