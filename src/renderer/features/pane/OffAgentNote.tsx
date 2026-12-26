import type { JSX } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { NOT_READY_TEXT, type ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { agentSection } from '../../state/agentSection'
import { switchOnLabel } from '../../state/switchOnAgent'
import { useDialogActions } from '../dialogs'
import { ScheduleBar } from '../schedule'

/** In place of the message box while a session's agent is switched off. The person switches it on in Settings, which says who receives the text. */
export function OffAgentNote({ agent, sessionId }: { agent: ProviderInfo; sessionId: SessionId }): JSX.Element {
  const { openSettings } = useDialogActions()
  const { label } = PROVIDERS[agent.id].text
  const missing = agent.readiness === 'not-available'
  return (
    <div className="agent-off" data-testid="agent-off-note">
      <ScheduleBar sessionId={sessionId} />
      <div className="agent-off-line">
        <p className="muted">
          {label} {missing ? NOT_READY_TEXT['not-available'] : 'is switched off'}, so this chat can only be read.
        </p>
        {!missing && (
          <button className="btn" data-testid="agent-off-settings" onClick={() => { openSettings(agentSection(agent.id)) }}>{switchOnLabel(agent.id)}</button>
        )}
      </div>
    </div>
  )
}
