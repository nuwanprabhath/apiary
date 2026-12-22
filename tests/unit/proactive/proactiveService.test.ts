import { asSessionId } from '@shared/domain/ids'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Offer, ProactiveState } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { CodeCipher } from '../../../src/main/fs/codeCipher'
import { AgentToken } from '../../../src/main/proactive/agentToken'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const offer = (): Offer => ({
  id: 'o1', createdAt: 1, expiresAt: 100, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 1 },
  summary: 's', why: 'w', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false,
})

function build(settings: ProactiveSettings = PROACTIVE_DEFAULTS) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-svc-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const emitted: ProactiveState[] = []
  const saved: ProactiveSettings[] = []
  const service = new ProactiveService({
    store, settings: () => settings, saveSettings: (s) => { saved.push(s) }, now: () => 50, emit: (s) => { emitted.push(s) }, agentToken: { set: async () => {}, clear: () => {}, isSet: () => false },
  })
  return { service, store, emitted, saved }
}

afterEach(() => { vi.useRealTimers() })

describe('ProactiveService choice targets', () => {
  it('state names each choice from main and a yes for an unresolved target is refused, leaving the offer open', () => {
    const { service } = build()
    service.setDescriber((a) => (a.kind === 'sendToSession' ? { resolved: false, name: 'A session Apiary cannot find', detail: 'abcd1234' } : { resolved: true, name: 'x', detail: '' }))
    service.addOffer({ ...offer(), choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-0', message: 'hi' }] })
    expect(service.state().targets['o1']).toEqual([{ resolved: false, name: 'A session Apiary cannot find', detail: 'abcd1234' }])
    expect(service.answer('o1', { kind: 'yes' }, 'apiary')).toMatch(/cannot find the target/)
    expect(service.offers.get('o1')?.state).toBe('offered')
  })
})

describe('ProactiveService and the status commands', () => {
  const statusCommands = [{ name: 'disk', command: 'df -h' }]

  it('an export holds them and "delete my data" clears them', () => {
    const { service, saved } = build({ ...PROACTIVE_DEFAULTS, statusCommands })
    expect(service.exportable().settings).toMatchObject({ statusCommands })
    service.forgetAll()
    expect(saved.at(-1)?.statusCommands).toEqual([])
  })
})

describe('ProactiveService', () => {
  it('an offer left approved by the last run is settled as not run when the service starts', () => {
    const { store } = build()
    const approved: Offer = { ...offer(), id: 'left', state: 'approved', chosen: 0 }
    store.update((d) => ({ ...d, offers: [approved, { ...offer(), id: 'open' }] }))
    const again = new ProactiveService({
      store, settings: () => PROACTIVE_DEFAULTS, saveSettings: () => {}, now: () => 60, emit: () => {}, agentToken: { set: async () => {}, clear: () => {}, isSet: () => false },
    })
    expect(again.offers.get('left')).toMatchObject({ state: 'reported', reports: [{ at: 60, text: 'Not run: Apiary restarted.' }] })
    expect(again.offers.get('open')?.state).toBe('offered')
    expect(store.read().offers.find((o) => o.id === 'left')?.state).toBe('reported')
  })

  it('an answer that changes nothing neither saves nor tells the windows', () => {
    const { service, store, emitted } = build()
    service.addOffer(offer())
    service.answer('o1', { kind: 'yes' }, 'apiary')
    const update = vi.spyOn(store, 'update')
    const before = emitted.length
    expect(service.answer('o1', { kind: 'yes' }, 'slack')).toMatch(/Already approved/)
    expect(service.answer('nope', { kind: 'yes' }, 'slack')).toMatch(/no offer nope/i)
    expect(update).not.toHaveBeenCalled()
    expect(emitted).toHaveLength(before)
  })
  it('an answer that changes the offer saves and tells the windows once', () => {
    const { service, store, emitted } = build()
    service.addOffer(offer())
    const update = vi.spyOn(store, 'update')
    const before = emitted.length
    expect(service.answer('o1', { kind: 'no' }, 'apiary')).toBeNull()
    expect(update).toHaveBeenCalledTimes(1)
    expect(emitted).toHaveLength(before + 1)
    expect(emitted.at(-1)?.offers[0]?.state).toBe('declined')
  })
  it('accepting a suggestion whose id is already a rule adds nothing', () => {
    const rule = { id: 'r1', group: 'ciWrite' as const, mode: 'act' as const, scope: {}, source: 'user' as const, createdAt: 1, evidence: { offerIds: [], actionIds: [] } }
    const { service, saved } = build({ ...PROACTIVE_DEFAULTS, rules: [rule] })
    service.setSuggestions([{ id: 'r1', rule: { group: 'ciWrite', mode: 'off', scope: {}, evidence: { offerIds: [], actionIds: [] } }, question: 'stop asking?' }])
    service.ruleAction('', { kind: 'acceptSuggestion', suggestionId: 'r1' })
    expect(saved).toEqual([])
    expect(service.state().suggestions).toEqual([])
  })
  it('accepting a new suggestion adds the rule once', () => {
    const { service, saved } = build()
    service.setSuggestions([{ id: 's1', rule: { group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, evidence: { offerIds: [], actionIds: [] } }, question: 'q' }])
    service.ruleAction('', { kind: 'acceptSuggestion', suggestionId: 's1' })
    expect(saved).toHaveLength(1)
    expect(saved[0]?.rules.map((r) => [r.id, r.source])).toEqual([['s1', 'suggested']])
  })

  it('Run now tells the listeners the routine id, and ignores an id that is no routine', () => {
    const { service } = build()
    const heard: string[] = []
    service.onRunRoutine((id) => { heard.push(id) })
    service.runRoutine('morning-triage')
    service.runRoutine('nope')
    expect(heard).toEqual(['morning-triage'])
  })

  it('a token is kept sealed by the one AgentToken and only its presence is reported; null forgets it', async () => {
    const { store } = build()
    const cipher: CodeCipher = { ready: async () => true, available: async () => true, encrypt: async (t) => `sealed:${t}`, decrypt: async (e) => ({ text: e.slice(7), stale: false }) }
    const agentToken = new AgentToken(store, cipher)
    const service = new ProactiveService({ store, settings: () => PROACTIVE_DEFAULTS, saveSettings: () => {}, now: () => 50, emit: () => {}, agentToken })
    await service.setAgentToken('glpat-abcdefgh')
    expect(store.read().agentToken).toBe('sealed:glpat-abcdefgh')
    expect(JSON.stringify(service.state())).not.toContain('glpat')
    expect(service.state().agentTokenSet).toBe(true)
    await service.setAgentToken(null)
    expect(service.state().agentTokenSet).toBe(false)
  })

  it('its state carries the messages Regent sent to sessions, read afresh each time, and none before they are wired', () => {
    const { service } = build()
    expect(service.state().messages).toEqual([])
    let line = 'one'
    service.setSentMessages(() => [{ id: 'm1', sessionId: asSessionId('11111111-1111-4111-8111-111111111111'), title: 'Spec failures', at: 5, line, state: 'sent', why: null }])
    expect(service.state().messages.map((m) => m.line)).toEqual(['one'])
    line = 'two'
    expect(service.state().messages.map((m) => m.line)).toEqual(['two'])
  })
})
