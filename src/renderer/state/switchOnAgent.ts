/** The way to switching on a session's agent. Apart from `providerSwitchStore.ts`, which needs a window, so that the menus stay testable without one. */
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import type { ContextMenuItem } from '../ui/contextMenuItem'
import { agentSection } from './agentSection'

/** In the menu of a session whose agent is off: the way to where a person switches it on. None for one this build cannot run. */
export const switchOnItems = (off: ProviderInfo | null, openSettings: (section: string) => void): ContextMenuItem[] =>
  (off === null || off.readiness === 'not-available' ? [] : [{
    id: 'switch-on-agent', label: switchOnLabel(off.id), run: () => { openSettings(agentSection(off.id)) },
  }])

export const switchOnLabel = (id: ProviderId): string => `Switch on ${PROVIDERS[id].text.label}…`
