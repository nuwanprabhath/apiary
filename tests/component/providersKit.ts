/** Says how the fake's providers differ from a fresh install: which are on, and what their programs are. */
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { CAN_NOTHING, type ProviderInfo, type ProvidersState, type SessionCapabilities } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { lookedAt, providersStateOf, type ProviderWorld } from './fake/providers'
import type { FakeApiary } from './fakeApiary'

export type Changes = Partial<Record<ProviderId, Partial<ProviderInfo>>>

/** Antigravity switched on, ready at 1.6.3. */
export const AGY_ON: Partial<ProviderInfo> = { enabled: true, readiness: 'ready', version: '1.6.3' }
/** An agent this version has nothing for. */
export const UNAVAILABLE: Partial<ProviderInfo> = { capabilities: CAN_NOTHING }
export const AGY_OFF: Partial<ProviderInfo> = { enabled: false, readiness: 'off' }

/** Antigravity switched on, its program reporting less than it can do with sessions. */
export const agyWithout = (less: Partial<SessionCapabilities>): Partial<ProviderInfo> => {
  const { capabilities } = PROVIDERS.antigravity
  return { ...AGY_ON, capabilities: { ...capabilities, sessions: { ...capabilities.sessions, ...less } } }
}

/** `enabled` is the person's switch; the rest is what the program is, and was last seen to be. */
function apply(world: ProviderWorld, changes: Changes, defaultProvider: ProviderId): void {
  for (const id of PROVIDER_IDS) {
    const change = changes[id]
    if (change === undefined) continue
    const { enabled, ...seen } = change
    const prefs = world.settings.providers
    if (enabled !== undefined) world.settings.providers = { ...prefs, [id]: { ...prefs[id], enabled } }
    world.providerReports[id] = { ...world.providerReports[id], ...seen }
  }
  world.settings.defaultProvider = defaultProvider
}

/** The state main would announce with these differences: for a test that pushes one itself. */
export function providersState(changes: Changes, defaultProvider: ProviderId = 'claude'): ProvidersState {
  const world: ProviderWorld = { settings: { providers: DEFAULT_PROVIDER_PREFS, defaultProvider }, providerReports: lookedAt() }
  apply(world, changes, defaultProvider)
  return providersStateOf(world)
}

/** The differences, on the fake from the start: for `renderApp`'s `arrange`. */
export function arrangeProviders(fake: FakeApiary, changes: Changes, defaultProvider: ProviderId = 'claude'): void {
  fake.state.settings = { ...fake.state.settings }
  apply(fake.state, changes, defaultProvider)
  for (const id of PROVIDER_IDS) fake.state.programs[id] = { ...fake.state.programs[id], ...fake.state.providerReports[id] }
}
