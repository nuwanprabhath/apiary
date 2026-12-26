import { useCallback, useEffect, useRef } from 'react'
import { PROVIDER_IDS, type ProviderId, type SessionProvider } from '@shared/domain/ids'
import type { ProviderCapabilities, ProviderInfo, ProvidersState } from '@shared/domain/provider'
import { capabilitiesOf, PROVIDERS } from '@shared/providers'
import { useOpenProviders } from './activeTabsStore'
import { createIpcStore } from './createIpcStore'
import { background } from './policy'
import { providerSet } from './providerSet'
import { treeStore } from './treeStore'

/** What a window knows before main answers: Claude alone, as for someone who switched nothing on. */
const INITIAL: ProvidersState = {
  defaultProvider: 'claude',
  providers: PROVIDER_IDS.map((id) => ({
    id, enabled: PROVIDERS[id].alwaysOn, readiness: PROVIDERS[id].alwaysOn ? 'ready' : 'not-available',
    version: null, capabilities: PROVIDERS[id].capabilities, models: null,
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

/** What can be done now with a session of whichever agent is asked about, for a list of them. */
export function useCapabilitiesOf(): (provider: SessionProvider) => ProviderCapabilities {
  const { providers } = useProviders()
  return useCallback((provider) => providers.find((p) => p.id === provider)?.capabilities ?? capabilitiesOf(provider), [providers])
}

/** What can be done with a session of `provider` now. */
export const useCapabilities = (provider: SessionProvider): ProviderCapabilities => useCapabilitiesOf()(provider)

/**
 * The agent asked about when it is not switched on here, so that nothing can be started with it; null
 * when it is, when this build does not know it, and until main has answered.
 */
export function useOffAgentOf(): (provider: SessionProvider) => ProviderInfo | null {
  const { providers } = useProviders()
  const loaded = providersStore.useLoaded()
  return useCallback((provider) => (loaded ? providers.find((p) => p.id === provider && !p.enabled) ?? null : null), [loaded, providers])
}

export const useOffAgent = (provider: SessionProvider): ProviderInfo | null => useOffAgentOf()(provider)

/** The agents with a place on screen: switched on, open in a tab, or with a session listed. */
export function useProvidersInUse(): ReadonlySet<SessionProvider> {
  const { providers } = useProviders()
  const on = providers.filter((p) => p.enabled).map((p) => p.id)
  return providerSet([...on, ...useOpenProviders(), ...treeStore.useListedProviders()])
}

/** True once a session's agent has to be named on screen, because there is more than one. */
export const useSeveralProviders = (): boolean => useProvidersInUse().size > 1

/** Looks once for the program of every agent this Apiary can run, switched on or not. */
export function useLookForPrograms(): void {
  const { providers } = useProviders()
  const looked = useRef(new Set<ProviderId>())
  useEffect(() => {
    for (const { id, readiness } of providers) {
      if (readiness === 'not-available' || looked.current.has(id)) continue
      looked.current.add(id)
      background(probeProvider(id), 'app')
    }
  }, [providers])
}
