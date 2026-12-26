import { type JSX, use } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { formatDuration } from '@shared/time'
import { interruptChat } from '../../state/chatStore'
import { useSecondsClock } from '../../state/secondsClock'
import { AgentContext } from '../../ui/message/MessageRow'

/** The agent has said nothing for a while with nothing running: how long it has been, and a way out. */
export function QuietNotice({ sessionId, since }: { sessionId: SessionId; since: number }): JSX.Element | null {
  const now = useSecondsClock()
  const { provider } = use(AgentContext)
  if (provider === 'unknown') return null
  const { label, recipient } = PROVIDERS[provider].text
  const waited = formatDuration(Math.max(0, now - since))
  return (
    <div className="chat-interrupted" data-testid="chat-quiet">
      <p>{label} has not answered for {waited}. {recipient} may be busy; {label} keeps trying.</p>
      <button type="button" className="btn small" data-testid="chat-quiet-stop" onClick={() => { interruptChat(sessionId) }}>Stop</button>
    </div>
  )
}
