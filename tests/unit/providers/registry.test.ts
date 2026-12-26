import { describe, it, expect, vi } from 'vitest'
import { must } from '../../fixtures/must'
import { PROVIDER_IDS, asSessionId, type ProviderId, type SessionProvider } from '@shared/domain/ids'
import { CAN_NOTHING, type ProvidersState } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import type { AgentSettings } from '@shared/settings/providerOptions'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { ProviderRegistry } from '../../../src/main/providers/registry'
import { HandoverError, type ProviderAdapter } from '../../../src/main/providers/types'

const id = asSessionId('11111111-1111-4111-8111-111111111111')

function build(over: {
  settings?: Partial<AgentSettings>
  selectable?: ProviderId[]
  providerOf?: SessionProvider | null
} = {}) {
  const adapters = Object.fromEntries(PROVIDER_IDS.map((p) => [p, { id: p, capabilities: PROVIDERS[p].capabilities } as ProviderAdapter])) as Record<ProviderId, ProviderAdapter>
  const changed = vi.fn<(state: ProvidersState) => void>()
  const registry = new ProviderRegistry({
    adapters,
    settings: () => ({ providers: DEFAULT_PROVIDER_PREFS, providerOptions: {}, defaultProvider: 'claude', ...over.settings }),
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
    expect(() => registry.forStart({ provider: 'antigravity' })).toThrow('Antigravity is switched off in Settings → Antigravity')
    expect(registry.get('antigravity').id).toBe('antigravity')
    expect(registry.all().map((a) => a.id)).toEqual([...PROVIDER_IDS])
    expect(registry.state().providers.map((p) => p.readiness)).toEqual(['checking', 'off', 'off', 'off'])
  })

  it('a provider that is not released stays off whatever the file says', () => {
    const codexOn = { providers: { ...DEFAULT_PROVIDER_PREFS, codex: { enabled: true, binary: null, defaultModel: null } } }
    const { registry } = build({ settings: codexOn, selectable: ['claude', 'antigravity'] })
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
    expect(registry.ofSession(id, 'antigravity')?.id).toBe('antigravity')
    expect(registry.ofSession(id)?.id).toBe('claude')
    expect(build({ providerOf: 'codex' }).registry.ofSession(id)?.id).toBe('codex')
    expect(build({ providerOf: 'unknown' }).registry.ofSession(id)).toBeNull()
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

  it('a capability is what the adapter declares, less what the running program said it cannot do', () => {
    const { registry } = build()
    const declared = PROVIDERS.antigravity.capabilities
    expect(registry.capabilities('antigravity')).toEqual(declared)
    registry.report('antigravity', { capabilities: { ...declared, sessions: { ...declared.sessions, import: false, schedule: 'never' }, chat: null } })
    expect(registry.capabilities('antigravity')).toEqual({ ...declared, sessions: { ...declared.sessions, import: false, schedule: 'never' }, chat: null })
    expect(registry.state().providers[1]?.capabilities).toEqual(registry.capabilities('antigravity'))
    expect(registry.capabilities('unknown')).toEqual(CAN_NOTHING)
  })

  it('no report adds a capability', () => {
    const { registry } = build()
    registry.report('antigravity', { capabilities: PROVIDERS.claude.capabilities })
    const { terminal, chat, sessions, accounts, policy, residents } = PROVIDERS.antigravity.capabilities
    expect(registry.capabilities('antigravity')).toMatchObject({ terminal, sessions, accounts, policy, residents })
    expect(registry.capabilities('antigravity').chat?.aside).toBe(chat?.aside)
    registry.report('codex', { capabilities: PROVIDERS.claude.capabilities })
    const codex = registry.capabilities('codex')
    expect(codex).toMatchObject({ terminal: { fork: false, playbooks: false, modelCommand: null }, chat: { fork: false, permissionModes: ['manual', 'acceptEdits', 'auto'] }, policy: 'none', residents: false })
    expect(PROVIDERS.codex.capabilities.chat?.efforts).toEqual(expect.arrayContaining([...codex.chat?.efforts ?? []]))
  })

  it('an effort is the same one whatever its program calls it, and one it leaves out is gone', () => {
    const { registry } = build()
    const { capabilities } = PROVIDERS.claude
    const chat = must(capabilities.chat, 'Claude has a chat')
    const [low, medium] = chat.efforts
    registry.report('claude', { capabilities: { ...capabilities, chat: { ...chat, efforts: [{ id: must(medium, 'a second effort').id, label: 'Other words' }] } } })
    expect(low).toBeDefined()
    expect(registry.capabilities('claude').chat?.efforts).toEqual([medium])
  })
})

type Found = Awaited<ReturnType<ProviderAdapter['probe']>>

/** A registry whose antigravity answers a look only when the test says so. */
function looking(settings: () => Partial<AgentSettings> = () => agyOn) {
  const looks: ((found: Found) => void)[] = []
  const probe = vi.fn(() => new Promise<Found>((resolve) => { looks.push(resolve) }))
  const adapters = Object.fromEntries(PROVIDER_IDS.map((p) => [p, { id: p, capabilities: PROVIDERS[p].capabilities, probe } as unknown as ProviderAdapter])) as Record<ProviderId, ProviderAdapter>
  const registry = new ProviderRegistry({
    adapters,
    settings: () => ({ providers: DEFAULT_PROVIDER_PREFS, providerOptions: {}, defaultProvider: 'claude', ...settings() }),
    selectable: new Set<ProviderId>(['claude', 'antigravity']),
    providerOf: () => null,
    changed: () => {},
  })
  const shown = (): string | undefined => registry.state().providers[1]?.readiness
  return { registry, probe, looks, shown }
}

const READY: Found = { readiness: 'ready', version: '1.6.3' }
const GONE: Found = { readiness: 'not-found', version: null }

describe('looking for a program', () => {
  it('is one look for two who ask at once, and says checking until it answers', async () => {
    const { registry, probe, looks, shown } = looking()
    const both = Promise.all([registry.probe('antigravity'), registry.probe('antigravity')])
    expect(shown()).toBe('checking')
    looks[0]?.(READY)
    await both
    expect([probe.mock.calls.length, shown()]).toEqual([1, 'ready'])
    const again = registry.probe('antigravity')
    looks[1]?.(GONE)
    await again
    expect([probe.mock.calls.length, shown()]).toEqual([2, 'not-found'])
  })

  it('looks again at once when the path changed, and the old answer is dropped', async () => {
    let binary = '/old/agy'
    const { registry, probe, looks, shown } = looking(() => ({ providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: true, binary, defaultModel: null } } }))
    const old = registry.probe('antigravity')
    binary = '/new/agy'
    const fresh = registry.probe('antigravity')
    looks[1]?.(READY)
    await fresh
    looks[0]?.(GONE)
    await old
    expect([probe.mock.calls.length, shown()]).toEqual([2, 'ready'])
  })

  it('what was seen at another path is not said of the program at this one, even when the look at it fails', async () => {
    let binary = '/old/agy'
    const { registry, probe, shown } = looking(() => ({ providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: true, binary, defaultModel: null } } }))
    const declared = PROVIDERS.antigravity.capabilities
    registry.report('antigravity', { ...GONE, version: '1.0.0', models: [], capabilities: { ...declared, chat: null } })
    binary = '/new/agy'
    expect(registry.state().providers[1]).toMatchObject({ readiness: 'checking', version: null, models: null, capabilities: declared })
    await expect(registry.requireFound('antigravity')).resolves.toBeUndefined()
    probe.mockImplementationOnce(() => Promise.reject(new Error('broke')))
    await registry.probe('antigravity')
    expect(shown()).toBe('ready')
  })

  it('after a failed start does not forget that nobody is signed in', async () => {
    const { registry, looks, shown } = looking()
    registry.report('antigravity', { readiness: 'signed-out' })
    const after = registry.probe('antigravity', true)
    looks[0]?.(READY)
    await after
    expect(shown()).toBe('signed-out')
    const gone = registry.probe('antigravity', true)
    looks[1]?.(GONE)
    await gone
    expect(shown()).toBe('not-found')
  })

  it('keeps no look that failed, keeps what it knew, and is never left checking', async () => {
    const { registry, probe, looks, shown } = looking()
    probe.mockImplementationOnce(() => Promise.reject(new Error('broke')))
    await registry.probe('antigravity')
    expect(shown()).toBe('ready')
    const again = registry.probe('antigravity')
    looks[0]?.(GONE)
    await again
    probe.mockImplementationOnce(() => { throw new Error('broke at once') })
    await registry.probe('antigravity')
    expect([probe.mock.calls.length, shown()]).toEqual([3, 'not-found'])
  })

  it('a program that was not found is looked for again before it is started, and refused only while it is gone', async () => {
    const { registry, probe, looks } = looking()
    await registry.requireFound('antigravity')
    expect(probe).not.toHaveBeenCalled()
    registry.report('antigravity', GONE)
    const refused = registry.requireFound('antigravity')
    looks[0]?.(GONE)
    await expect(refused).rejects.toThrow('Antigravity was not found')
    const installed = registry.requireFound('antigravity')
    looks[1]?.(READY)
    await expect(installed).resolves.toBeUndefined()
  })

  it('looks for nothing that cannot be switched on here', async () => {
    const { registry, probe } = looking()
    await registry.probe('codex')
    expect(probe).not.toHaveBeenCalled()
  })
})
