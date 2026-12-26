/** Which agents have a page in Settings, and which rows of its descriptor a page shows now. */
import { useMemo } from 'react'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { type ProviderCapabilities, type ProviderInfo, UTILITY_PROVIDER } from '@shared/domain/provider'
import { PROVIDERS, type ProviderField } from '@shared/providers'
import { useProviders } from '../../state/providersStore'
import { remoteHost } from '../../state/windowParams'

/**
 * The agents that can be switched on here. None on a remote window's view of this computer: what is
 * known of the agents is what the work machine says of its own.
 */
export function useAgentPages(machineHost: string | null): readonly ProviderInfo[] {
  const { providers } = useProviders()
  const known = remoteHost() === null || machineHost !== null
  return useMemo(() => (known ? providers.filter((p) => p.readiness !== 'not-available') : []), [known, providers])
}

function supports(can: ProviderCapabilities, field: ProviderField): boolean {
  switch (field.kind) {
    case 'model': return can.chat?.models === true
    case 'mode': return (can.chat?.permissionModes.length ?? 0) > 0
    case 'override': return can.chat !== null && (field.key === 'autoContinue' ? can.accounts.limitReset : can.terminal !== null)
    case 'accounts': return can.accounts.customConfigDir
    case 'meter': return can.accounts.usageMeter
    case 'program': case 'startMenus': case 'helpersRead': return true
  }
}

/** The rows of an agent's page: none while it is off, and none for what it cannot do now. */
export function shownFields({ id, enabled, capabilities }: ProviderInfo, pages: readonly ProviderInfo[]): readonly ProviderField[] {
  if (!enabled) return []
  return PROVIDERS[id].fields.filter((f) => supports(capabilities, f) && (f.kind !== 'startMenus' || pages.length > 1))
}

const fieldOf = <K extends ProviderField['kind']>(id: ProviderId, kind: K): Extract<ProviderField, { kind: K }> | undefined =>
  PROVIDERS[id].fields.find((f): f is Extract<ProviderField, { kind: K }> => f.kind === kind)

/** The agent whose page holds a plugin's settings, for the usage meters; null for one that stays in Plugins. */
export const agentOfMeter = (pluginId: string): ProviderId | null =>
  PROVIDER_IDS.find((id) => fieldOf(id, 'meter')?.pluginId === pluginId) ?? null

/** The agent whose accounts Apiary keeps. */
export const ACCOUNTS_AGENT: ProviderId | null = PROVIDER_IDS.find((id) => fieldOf(id, 'accounts') !== undefined) ?? null

/** Who designs a theme or a pet, by name. */
export const DESIGNER = PROVIDERS[UTILITY_PROVIDER].text.label
