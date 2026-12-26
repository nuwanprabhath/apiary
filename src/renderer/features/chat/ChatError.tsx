import { type JSX, use } from 'react'
import { CONVERSATION_GONE_TEXT } from '@shared/domain/provider'
import { AgentContext, useAgentName } from '../../ui/message/MessageRow'

/** Why the chat's process stopped, and, when the agent has lost the conversation, a way on. */
export function ChatError({ error }: { error: string }): JSX.Element {
  const agent = useAgentName()
  const { continueInNew } = use(AgentContext)
  return (
    <div className="chat-error" data-testid="chat-error">
      <p>{agent} stopped: {error}</p>
      {error === CONVERSATION_GONE_TEXT && (
        <button type="button" className="btn small" data-testid="chat-continue-new" onClick={continueInNew}>New session</button>
      )}
    </div>
  )
}
