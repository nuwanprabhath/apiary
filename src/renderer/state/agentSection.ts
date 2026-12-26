import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'

/** The id of an agent's own page in Settings; `providers` is the page about all of them. */
export const agentSection = (id: ProviderId): string => `provider-${id}`

/** The agent whose page holds a plugin's settings, for the usage meters; null for one that stays in Plugins. */
export const agentOfMeter = (pluginId: string): ProviderId | null =>
  PROVIDER_IDS.find((id) => PROVIDERS[id].fields.some((f) => f.kind === 'meter' && f.pluginId === pluginId)) ?? null

/** Where Settings has a plugin's settings. */
export function pluginSection(pluginId: string): string {
  const agent = agentOfMeter(pluginId)
  return agent === null ? 'plugins' : agentSection(agent)
}
