/** Turns providers on in the fake, the way main reports them once one is released. */
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderInfo, ProvidersState } from '@shared/domain/provider'
import { FAKE_PROVIDERS } from './fake/providers'
import type { FakeApiary } from './fakeApiary'

export type Changes = Partial<Record<ProviderId, Partial<ProviderInfo>>>

/** Antigravity released and switched on, ready at 1.6.3. */
export const AGY_ON: Partial<ProviderInfo> = { enabled: true, readiness: 'ready', version: '1.6.3' }
export const AGY_OFF: Partial<ProviderInfo> = { enabled: false, readiness: 'off' }

export function providersState(changes: Changes, defaultProvider: ProviderId = 'claude'): ProvidersState {
  return { defaultProvider, providers: FAKE_PROVIDERS.providers.map((p) => ({ ...p, ...changes[p.id] })) }
}

/** What main answers from the start: for `renderApp`'s `arrange`. */
export function arrangeProviders(fake: FakeApiary, changes: Changes, defaultProvider: ProviderId = 'claude'): void {
  const state = providersState(changes, defaultProvider)
  fake.override('providersState', async () => state)
  fake.override('providersProbe', async () => state)
}
