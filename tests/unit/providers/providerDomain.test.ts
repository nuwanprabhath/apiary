import { describe, expect, it } from 'vitest'
import { asPtyId, asSessionId, isProviderId, PROVIDER_IDS } from '@shared/domain/ids'
import {
  ASSISTANT_PROVIDER, HANDOVER_MAX_CHARS, isProviderSwitch, isSessionStart, PROVIDER_CAPABILITIES, PROVIDER_TEXT,
  RELEASED_PROVIDERS, UTILITY_PROVIDER, type HandoverDraft, type HandoverNote, type ProvidersState, type ProviderUsage,
  type SwitchResult,
} from '@shared/domain/provider'

const change = { provider: 'antigravity', handover: 'note', agreedRecipient: 'antigravity', stopOld: false }

describe('provider ids', () => {
  it('are a closed list', () => {
    expect(PROVIDER_IDS).toEqual(['claude', 'antigravity', 'codex'])
    expect(isProviderId('codex')).toBe(true)
    expect(isProviderId('gemini')).toBe(false)
    expect(isProviderId(undefined)).toBe(false)
  })

  it('release Claude and Antigravity, and Claude alone runs the helpers and the residents', () => {
    expect(RELEASED_PROVIDERS).toEqual(['claude', 'antigravity'])
    expect(UTILITY_PROVIDER).toBe('claude')
    expect(ASSISTANT_PROVIDER).toBe('claude')
  })

  it('each have their words and capabilities', () => {
    expect(PROVIDER_TEXT.antigravity).toEqual({ label: 'Antigravity', badge: 'AG', recipient: 'Google', command: 'agy' })
    expect(PROVIDER_CAPABILITIES.claude.residents).toBe(true)
    expect(PROVIDER_CAPABILITIES.antigravity.sessions.schedule).toBe('while-open')
    expect(PROVIDER_CAPABILITIES.antigravity.accounts).toMatchObject({ usageMeter: true, customConfigDir: false })
    expect(PROVIDER_CAPABILITIES.codex).toMatchObject({ terminal: null, chat: null, residents: false })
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
      providers: [{ id: 'claude', enabled: true, readiness: 'ready', version: null, capabilities: PROVIDER_CAPABILITIES.claude, models: null }],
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
