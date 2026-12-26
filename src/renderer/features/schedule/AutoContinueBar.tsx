import { type JSX, use } from 'react'
import { useCapabilities } from '../../state/providersStore'
import { AgentContext } from '../../ui/message/MessageRow'
import type { SessionId } from '@shared/domain/ids'
import { AUTO_CONTINUE_KEY } from '@shared/autoContinue'
import type { ScheduledMessage } from '@shared/domain/schedule'
import { RefreshIcon } from '../../ui/icons'
import { showChatSetting, useAutoContinue } from '../../state/chatSettingsStore'
import { cancelSchedule, useSessionSchedules } from '../../state/scheduleStore'
import { useEffective } from '../../state/agentSettings'
import { useSecondsClock } from '../../state/secondsClock'
import { whenWords } from './scheduleTime'
import { tooltip } from '@shared/text'

const PILL_TITLE = 'This chat continues by itself when a usage limit resets. Turn it off in chat settings.'

/**
 * Above the message box: the line for a continuation that is waiting ("Limit reached — continues
 * at 3:02 pm today", with Cancel), or, with none waiting, a pill saying this chat continues by
 * itself when only it has auto continue on (Settings has it off for its agent).
 */
export function AutoContinueBar({ sessionId }: { sessionId: SessionId }): JSX.Element | null {
  const { messages } = useSessionSchedules(sessionId)
  const { provider } = use(AgentContext)
  const value = useAutoContinue(sessionId, provider)
  const inSettings = useEffective(provider, 'autoContinue')
  const { limitReset } = useCapabilities(provider).accounts
  const pending = messages.find((m) => m.auto === true && m.missed !== true)
  if (pending !== undefined) return <Pending message={pending} />
  if (!limitReset || !value.on || value.source !== 'chat' || inSettings) return null
  return (
    <div className="auto-continue-bar">
      <button
        type="button"
        className="btn small auto-continue-pill"
        data-testid="auto-continue-pill"
        title={PILL_TITLE}
        onClick={() => { showChatSetting(sessionId, AUTO_CONTINUE_KEY) }}
      >
        <RefreshIcon className="auto-continue-icon" />
        <span>Auto continue</span>
      </button>
    </div>
  )
}

/** Its own component, so a message box with nothing waiting does not read the clock. */
function Pending({ message }: { message: ScheduledMessage }): JSX.Element {
  const now = useSecondsClock()
  const text = message.waitingFor === 'answer'
    ? 'Limit reset — waits for an answer in the terminal, then continues'
    : `Limit reached — continues at ${whenWords(message.at, now)}`
  return (
    <div className="auto-continue-bar">
      <div className="auto-continue-pending" data-testid="auto-continue-pending" role="status">
        <RefreshIcon className="auto-continue-icon" />
        <span className="auto-continue-text" title={tooltip(text)}>{text}</span>
        <button type="button" className="auto-continue-cancel" data-testid="auto-continue-cancel" onClick={() => { cancelSchedule(message.id) }}>
          Cancel
        </button>
      </div>
    </div>
  )
}
