import type { JSX } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { RegentMessage } from '@shared/domain/regentMessages'
import { formatMessageTime } from '@shared/time'
import { useOpenSession } from '../../workspace'
import { tooltip } from '@shared/text'

/** What became of a message, in a person's words. */
function whatBecame({ state, why }: RegentMessage): string {
  switch (state) {
    case 'sent': return 'Sent'
    case 'received': return 'Received'
    case 'answered': return 'Answered'
    case 'notReceived': return 'Not received'
    case 'refused': return why === null ? 'Not sent' : `Not sent: ${why}`
  }
}

function Message({ message, open }: { message: RegentMessage; open: (sessionId: SessionId) => void }): JSX.Element {
  const { sessionId, title } = message
  return (
    <article className="proactive-offer" data-kind="message" data-state={message.state} data-testid={`sent-message-${message.id}`}>
      <header className="proactive-entry-title">
        {title === null
          ? <span className="proactive-entry-kind">A session no longer in Apiary</span>
          : <button type="button" className="proactive-entry-session" title={tooltip(title)} onClick={() => { open(sessionId) }}>{title}</button>}
      </header>
      <p className="proactive-meta">
        <span className="proactive-offer-state" data-failed={message.state === 'notReceived' || message.state === 'refused'}>{whatBecame(message)}</span>
        {' · '}
        <time dateTime={new Date(message.at).toISOString()}>{formatMessageTime(message.at)}</time>
      </p>
      <p className="proactive-entry-text">{message.line}</p>
    </article>
  )
}

/** The messages Regent sent to sessions and what became of each; nothing when it sent none. */
export function SentMessages({ messages }: { messages: readonly RegentMessage[] }): JSX.Element | null {
  const openSession = useOpenSession()
  if (messages.length === 0) return null
  return (
    <section className="proactive-group" aria-label="Messages to sessions" data-testid="sent-messages">
      <h3 className="proactive-section-head">Messages to sessions</h3>
      <div className="proactive-list">{messages.map((m) => <Message key={m.id} message={m} open={openSession} />)}</div>
    </section>
  )
}
