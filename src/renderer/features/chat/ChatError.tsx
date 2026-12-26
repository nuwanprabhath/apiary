import { type JSX, use } from 'react'
import type { ChatErrorCode } from '@shared/domain/chat'
import { askSetUp } from '../../state/helperReady'
import { AgentContext, useAgentName } from '../../ui/message/MessageRow'

/** Why the chat's process stopped and, where there is one, a way on. */
export function ChatError({ error, errorCode }: { error: string; errorCode?: ChatErrorCode | null }): JSX.Element {
  const agent = useAgentName()
  const { provider, continueInNew } = use(AgentContext)
  const missing = errorCode === 'program-not-found'
  return (
    <div className="chat-error" data-testid="chat-error">
      <p>{missing ? `${agent} was not found.` : `${agent} stopped: ${error}`}</p>
      {missing && provider !== 'unknown' && (
        <button type="button" className="btn small" data-testid="chat-set-up" onClick={() => { askSetUp(provider) }}>Set it up</button>
      )}
      {errorCode === 'conversation-gone' && provider !== 'unknown' && (
        <button type="button" className="btn small" data-testid="chat-continue-new" onClick={continueInNew}>New session</button>
      )}
    </div>
  )
}
