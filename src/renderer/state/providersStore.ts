import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES, type ProviderInfo, type ProvidersState } from '@shared/domain/provider'
import { useActiveTabs } from './activeTabsStore'
import { createIpcStore } from './createIpcStore'

/** What a window knows before main answers: Claude alone, as for someone who switched nothing on. */
const INITIAL: ProvidersState = {
  defaultProvider: 'claude',
  providers: PROVIDER_IDS.map((id) => ({
    id, enabled: id === 'claude', readiness: id === 'claude' ? 'ready' : 'not-available',
    version: null, capabilities: PROVIDER_CAPABILITIES[id], models: null,
  })),
}

const providersStore = createIpcStore<ProvidersState>({
  scope: 'app',
  initial: INITIAL,
  fetch: () => window.apiary.providersState(),
  subscribe: (push) => window.apiary.onProvidersChanged(push),
})

/** Every provider, switched on or not, and which one new sessions start in. */
export function useProviders(): ProvidersState {
  return providersStore.useStore()
}

/** Looks for a provider's program again, at the path saved now. Returned: Settings shows the answer. */
export const probeProvider = (id: ProviderId): Promise<ProvidersState> => window.apiary.providersProbe(id)

export function useProviderInfo(id: ProviderId): ProviderInfo {
  const found = useProviders().providers.find((p) => p.id === id)
  if (found === undefined) throw new Error(`Unknown provider: ${id}`)
  return found
}

/** True once a provider has to be named on screen: a second one is on, or a session of one is open. */
export function useSeveralProviders(): boolean {
  const { providers } = useProviders()
  const tabs = useActiveTabs()
  return providers.filter((p) => p.enabled).length > 1 || tabs.some((t) => t.provider !== 'claude')
}
