/** Whether a provider has anything to be asked or said about, so Settings stays quiet until it does. */
import type { ProviderId } from '@shared/domain/ids'
import { useProviderInfo, useProviders } from '../../state/providersStore'
import { treeStore } from '../../state/treeStore'

/** True once there is a choice to make: more than one provider can be switched on here. */
export function useProvidersOffered(): boolean {
  return useProviders().providers.filter((p) => p.readiness !== 'not-available').length > 1
}

/** True when the provider is switched on, or Apiary lists sessions of it. */
export function useProviderInUse(id: ProviderId): boolean {
  const { enabled } = useProviderInfo(id)
  const listed = treeStore.useTree().some((project) => project.sessions.some((s) => s.provider === id))
  return enabled || listed
}

/** Auto continue needs it: without reset times to read there is nothing to wait for. */
export const useLimitResetKnown = (): boolean => useProviderInfo('claude').capabilities.accounts.limitReset
