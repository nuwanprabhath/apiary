import type { ProviderId } from '@shared/domain/ids'

/** The id of an agent's own page in Settings; `providers` is the page about all of them. */
export const agentSection = (id: ProviderId): string => `provider-${id}`
