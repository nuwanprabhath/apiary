import { describe, expect, it } from 'vitest'
import { asPtyId, asSessionId, isProviderId, PROVIDER_IDS } from '@shared/domain/ids'
import {
  ASSISTANT_PROVIDER, HANDOVER_MAX_CHARS, isProviderSwitch, isSessionStart, UTILITY_PROVIDER,
  type HandoverDraft, type HandoverNote, type ProvidersState, type ProviderUsage, type SwitchResult,
} from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'

const change = { provider: 'antigravity', handover: 'note', agreedRecipient: 'antigravity', stopOld: false }

describe('provider ids', () => {
  it('are a closed list', () => {
    expect(PROVIDER_IDS).toEqual(['claude', 'antigravity', 'codex', 'opencode'])
    expect(isProviderId('codex')).toBe(true)
    expect(isProviderId('gemini')).toBe(false)
    expect(isProviderId(undefined)).toBe(false)
  })

  it('release Claude and Antigravity, and Claude alone runs the helpers and the residents', () => {
    expect(PROVIDER_IDS.filter((id) => PROVIDERS[id].status === 'released')).toEqual(['claude', 'antigravity'])
    expect(UTILITY_PROVIDER).toBe('claude')
    expect(ASSISTANT_PROVIDER).toBe('claude')
  })

  it('each have their words and capabilities', () => {
    expect(PROVIDERS.antigravity.text).toMatchObject({ label: 'Antigravity', recipient: 'Google', command: 'agy' })
    expect(PROVIDERS.antigravity.badge.letters).toBe('AG')
    for (const id of PROVIDER_IDS) expect(PROVIDERS[id].id).toBe(id)
    expect(PROVIDERS.claude.capabilities.residents).toBe(true)
    expect(PROVIDERS.antigravity.capabilities.sessions.schedule).toBe('while-open')
    expect(PROVIDERS.antigravity.capabilities.accounts).toMatchObject({ usageMeter: true, customConfigDir: false })
    expect(PROVIDERS.codex.capabilities).toMatchObject({ terminal: { fork: false }, chat: { permissionModes: ['manual', 'acceptEdits', 'auto'] }, residents: false })
    expect(PROVIDERS.opencode.capabilities).toMatchObject({ chat: { fork: true }, policy: 'none', residents: false })
  })
})

describe('isProviderSwitch', () => {
  it('accepts a switch that names its own recipient, with a note or without', () => {
    expect(isProviderSwitch(change)).toBe(true)
    expect(isProviderSwitch({ ...change, handover: null })).toBe(true)
    expect(isProviderSwitch({ ...change, handover: 'x'.repeat(HANDOVER_MAX_CHARS) })).toBe(true)
  })

  it('a switch that names another recipient is refused', () => {
    expect(isProviderSwitch({ ...change, agreedRecipient: 'claude' })).toBe(false)
  })

  it('refuses a note over the limit, an unknown provider and a missing stopOld', () => {
    expect(isProviderSwitch({ ...change, handover: 'x'.repeat(HANDOVER_MAX_CHARS + 1) })).toBe(false)
    expect(isProviderSwitch({ ...change, provider: 'gemini', agreedRecipient: 'gemini' })).toBe(false)
    expect(isProviderSwitch({ provider: 'claude', handover: null, agreedRecipient: 'claude' })).toBe(false)
    expect(isProviderSwitch(null)).toBe(false)
  })
})

describe('isSessionStart', () => {
  it('accepts an empty start or a known provider and surface', () => {
    expect(isSessionStart({})).toBe(true)
    expect(isSessionStart({ provider: 'antigravity', surface: 'chat' })).toBe(true)
  })

  it('refuses anything else', () => {
    expect(isSessionStart({ provider: 'gemini' })).toBe(false)
    expect(isSessionStart({ surface: 'window' })).toBe(false)
    expect(isSessionStart('claude')).toBe(false)
  })
})

describe('what crosses to the renderer', () => {
  it('is plain data', () => {
    const providers: ProvidersState = {
      defaultProvider: 'claude',
      providers: [{ id: 'claude', enabled: true, readiness: 'ready', version: null, capabilities: PROVIDERS.claude.capabilities, models: null }],
    }
    const draft: HandoverDraft = { from: asSessionId('s'), text: 't', carried: null, writer: null, noWriterReason: 'offline' }
    const note: HandoverNote = { ok: false, reason: 'timeout' }
    const result: SwitchResult = {
      session: { ptyId: asPtyId('p'), cwd: '/p', label: 'l', provider: 'antigravity', sessionId: null },
      unsentNote: null, error: null,
    }
    const usage: ProviderUsage = { windows: [{ group: null, label: 'Week', usedPercent: 1, resetsAtMs: null }], fetchedAtMs: 1 }
    const all = [providers, draft, note, result, usage]
    expect(structuredClone(all)).toEqual(all)
  })
})
