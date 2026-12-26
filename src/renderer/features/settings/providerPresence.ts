import type { ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { useProviders } from '../../state/providersStore'

/** The agents auto continue works for: without reset times to read there is nothing to wait for. */
export const useLimitResetAgents = (): readonly ProviderInfo[] =>
  useProviders().providers.filter((p) => p.enabled && p.capabilities.accounts.limitReset)

export const namesOf = (agents: readonly ProviderInfo[]): string => agents.map((p) => PROVIDERS[p.id].text.label).join(', ')
