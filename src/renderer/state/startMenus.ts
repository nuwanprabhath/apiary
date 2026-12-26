import { useMemo } from 'react'
import type { ProviderInfo } from '@shared/domain/provider'
import { startMenuAgents } from '@shared/settings/providerOptions'
import { useProviders } from './providersStore'
import { agentsOn } from './providerSwitchStore'
import { useAppSettings } from './settingsStore'

/** The agents a start menu offers (`startMenuAgents`), and what is known of each. */
export function useStartMenuAgents(): readonly ProviderInfo[] {
  const { providers } = useProviders()
  const { providerOptions } = useAppSettings()
  return useMemo(() => {
    const shown = startMenuAgents(providers.filter((p) => p.enabled).map((p) => p.id), providerOptions)
    return providers.filter((p) => shown.includes(p.id))
  }, [providers, providerOptions])
}

/** What a new session can be started with, the default first; none while there is only one to choose. */
export function useStartChoices(): readonly ProviderInfo[] {
  const state = useProviders()
  const offered = useStartMenuAgents()
  return useMemo(() => (offered.length < 2 ? [] : agentsOn(state).filter((p) => offered.includes(p))), [state, offered])
}
