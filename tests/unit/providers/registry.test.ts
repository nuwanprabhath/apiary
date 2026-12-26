import { describe, it, expect, vi } from 'vitest'
import { PROVIDER_IDS, asSessionId, type ProviderId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES, RELEASED_PROVIDERS, type ProvidersState } from '@shared/domain/provider'
import { DEFAULT_PROVIDER_PREFS, type ProviderSettings } from '@shared/settings/providers'
import { ProviderRegistry } from '../../../src/main/providers/registry'
import { HandoverError, type ProviderAdapter } from '../../../src/main/providers/types'

const id = asSessionId('11111111-1111-4111-8111-111111111111')

function build(over: {
  settings?: Partial<ProviderSettings>
  selectable?: ProviderId[]
  providerOf?: ProviderId | null
} = {}) {
  const adapters = Object.fromEntries(PROVIDER_IDS.map((p) => [p, { id: p, capabilities: PROVIDER_CAPABILITIES[p] } as ProviderAdapter])) as Record<ProviderId, ProviderAdapter>
  const changed = vi.fn<(state: ProvidersState) => void>()
  const registry = new ProviderRegistry({
    adapters,
    settings: () => ({ claudeBin: null, providers: DEFAULT_PROVIDER_PREFS, defaultProvider: 'claude', ...over.settings }),
    selectable: new Set(over.selectable ?? PROVIDER_IDS),
    providerOf: () => over.providerOf ?? null,
    changed,
  })
  return { registry, changed }
}

const agyOn = { providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: true, binary: null, defaultModel: null } } }

describe('ProviderRegistry', () => {
  it('refuses to start a provider that is off, and can still read it', () => {
    const { registry } = build()
    expect(() => registry.forStart({ provider: 'antigravity' })).toThrow('Antigravity is switched off in Settings → Providers')
    expect(registry.get('antigravity').id).toBe('antigravity')
    expect(registry.all().map((a) => a.id)).toEqual(['claude', 'antigravity', 'codex'])
    expect(registry.state().providers.map((p) => p.readiness)).toEqual(['ready', 'off', 'off'])
  })

  it('a provider that is not released stays off whatever the file says', () => {
    const codexOn = { providers: { ...DEFAULT_PROVIDER_PREFS, codex: { enabled: true, binary: null, defaultModel: null } } }
    const { registry } = build({ settings: codexOn, selectable: [...RELEASED_PROVIDERS] })
    expect(registry.isEnabled('codex')).toBe(false)
    expect(registry.state().providers[2]).toMatchObject({ enabled: false, readiness: 'not-available' })
    expect(() => registry.forStart({ provider: 'codex' })).toThrow('switched off')
  })

  it('starts the default provider, and Claude when the default cannot start', () => {
    expect(build({ settings: { ...agyOn, defaultProvider: 'antigravity' } }).registry.forStart().id).toBe('antigravity')
    const unreleased = build({ settings: { ...agyOn, defaultProvider: 'antigravity' }, selectable: ['claude'] }).registry
    expect(unreleased.forStart().id).toBe('claude')
    expect(unreleased.state().defaultProvider).toBe('claude')
  })

  it('a tab\'s own provider wins over an unknown row', () => {
    const { registry } = build({ providerOf: null })
    expect(registry.ofSession(id, 'antigravity').id).toBe('antigravity')
    expect(registry.ofSession(id).id).toBe('claude')
    expect(build({ providerOf: 'codex' }).registry.ofSession(id).id).toBe('codex')
  })

  it('a handover failure carries its reason', () => {
    expect(new HandoverError('limit').reason).toBe('limit')
  })

  it('keeps what each report said and announces the new state', () => {
    const { registry, changed } = build({ settings: agyOn })
    registry.report('antigravity', { version: '1.6.3' })
    registry.report('antigravity', { readiness: 'signed-out' })
    expect(registry.state().providers[1]).toMatchObject({ version: '1.6.3', readiness: 'signed-out', models: null })
    expect(changed).toHaveBeenLastCalledWith(registry.state())
  })
})
