/** Which agent the new-worktree dialog's session starts with. */
import { useState } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { canStart, type ProviderInfo, type SessionStart } from '@shared/domain/provider'
import { useProviders } from '../../state/providersStore'
import { useStartChoices } from '../../state/startMenus'

export interface WorktreeAgent {
  /** The agents to pick between; none while there is only one. */
  choices: readonly ProviderInfo[]
  provider: ProviderId
  setPicked: (provider: ProviderId) => void
  /** No agent can start here, so nothing may be made for one. */
  stuck: boolean
  /** What to send with the start: nothing with one agent, whose choice is main's. */
  starting: [start?: SessionStart]
}

export function useWorktreeAgent(): WorktreeAgent {
  const providers = useProviders()
  const choices = useStartChoices()
  const [picked, setPicked] = useState<ProviderId>()
  // The one picked, else the default, else the first that can start; a look may end while this is open.
  const usable = choices.filter((c) => canStart(c.readiness))
  const provider = (usable.find((c) => c.id === picked) ?? usable[0])?.id ?? providers.defaultProvider
  const stuck = providers.providers.some((p) => p.id === provider && !canStart(p.readiness))
  return { choices, provider, setPicked, stuck, starting: choices.length > 0 ? [{ provider }] : [] }
}
