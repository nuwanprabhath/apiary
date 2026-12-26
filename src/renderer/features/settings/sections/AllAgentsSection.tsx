import { type JSX, useEffect, useState } from 'react'
import { UTILITY_PROVIDER, type ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { agentSection } from '../../../state/agentSection'
import { background } from '../../../state/policy'
import { probeProvider, useProviders } from '../../../state/providersStore'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { PreviewTag } from '../../../ui/PreviewTag'
import { ProviderBadge } from '../../../ui/ProviderBadge'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { useAgentPages } from '../agentPages'
import { DefaultProviderSelect } from '../controls/DefaultProviderSelect'
import { type DraftEdit, draftSwitch } from '../controls/draftFields'
import { STATE_TEXT, useProviderEdit } from '../controls/providerSwitch'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { AutoContinueSetting } from './AutoContinueSetting'

interface Props extends DraftEdit {
  machineHost: string | null
  onOpenSection: (id: string) => void
}

/** Settings → Agents → All agents: what holds for each agent that has no choice of its own, and how each one is. */
export function AllAgentsSection({ draft, patch, machineHost, onOpenSection }: Props): JSX.Element {
  const pages = useAgentPages(machineHost)
  return (
    <ErrorBoundary compact label="Agent settings">
      <div className="settings-groups" data-testid="providers-section">
        <SettingGroup title="Sessions" help="An agent’s own page can say otherwise for that agent.">
          {pages.length > 1 && <DefaultAgentRow draft={draft} patch={patch} />}
          <SurfaceRow draft={draft} patch={patch} />
          <CheckboxSetting
            {...draftSwitch('hideToolCallIo', { draft, patch })}
            label="Hide tool calls in the chat"
            help="Leaves out the boxes showing what the agent ran and what came back. This is where each Chat tab starts; its own &quot;Hide tool calls&quot; switch changes only what you are looking at."
          />
          <AutoContinueSetting draft={draft} patch={patch} />
        </SettingGroup>
        {pages.length > 0 && <AgentList pages={pages} onOpenSection={onOpenSection} />}
      </div>
    </ErrorBoundary>
  )
}

function DefaultAgentRow({ draft, patch }: DraftEdit): JSX.Element {
  const edit = useProviderEdit({ draft, patch })
  return (
    <SettingRow
      as="label" label="New sessions use" help="Open sessions keep the agent they started with."
      control={<DefaultProviderSelect edit={edit} />}
    >
      {edit.failure !== null && <span className="settings-help remote-pairing-error" role="alert">{edit.failure}</span>}
    </SettingRow>
  )
}

function SurfaceRow({ draft, patch }: DraftEdit): JSX.Element {
  return (
    <CheckboxSetting
      {...draftSwitch('transcriptChat', { draft, patch })}
      label="Run sessions as a chat, like the VS Code extension"
      help="Messages sent from a session&apos;s Chat tab stream their replies there, and tools ask for permission there. A session runs as a chat or in its terminal, not both: opening its terminal stops the chat, and the conversation carries on where it was."
      dependent={(
        <CheckboxSetting
          {...draftSwitch('newSessionsInChat', { draft, patch })}
          label="Open new sessions in the chat"
          help="A session started with + opens on its Chat tab instead of its terminal, and your first message starts it."
        />
      )}
    />
  )
}

/** Looks for the programs of the agents that are on as the page opens, so "Ready" is never a guess. True until all have answered. */
function useLookOnOpen(ids: ReadonlyArray<ProviderInfo['id']>): boolean {
  const [onOpen] = useState(ids)
  const [looking, setLooking] = useState(onOpen.length > 0)
  useEffect(() => {
    let open = true
    background(Promise.allSettled(onOpen.map(probeProvider)).then(() => { if (open) setLooking(false) }), 'app')
    return () => { open = false }
  }, [onOpen])
  return looking
}

function AgentList({ pages, onOpenSection }: { pages: readonly ProviderInfo[]; onOpenSection: (id: string) => void }): JSX.Element {
  const { providers } = useProviders()
  const looking = useLookOnOpen(pages.filter((p) => p.enabled).map((p) => p.id))
  return (
    <SettingGroup title="Agents" testId="agent-list">
      {providers.map(({ id, enabled, readiness, version }) => {
        const { label } = PROVIDERS[id].text
        const hasPage = pages.some((p) => p.id === id)
        return (
          <SettingRow
            key={id} testId={`agent-row-${id}`}
            label={<span className="provider-setting-name"><span aria-hidden="true"><ProviderBadge provider={id} /></span>{label}{hasPage && <PreviewTag provider={id} />}</span>}
            help={<span role="status" data-testid={`agent-state-${id}`}>{STATE_TEXT[enabled && looking ? 'checking' : readiness](id, version)}</span>}
            control={hasPage && (
              <button className="btn quiet small" data-testid={`agent-open-${id}`} aria-label={`${label} settings`} onClick={() => { onOpenSection(agentSection(id)) }}>
                Settings
              </button>
            )}
          />
        )
      })}
      <SettingRow label="Apiary’s own helpers" help={`Themes, pets, summaries and residents use ${PROVIDERS[UTILITY_PROVIDER].text.label}, also while it is hidden from the start menus.`} />
    </SettingGroup>
  )
}
