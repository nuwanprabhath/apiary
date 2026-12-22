import type { JSX } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { RegentMessage } from '@shared/domain/regentMessages'
import { formatMessageTime } from '@shared/time'
import { useOpenSession } from '../../workspace'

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
    <article className="proactive-offer proactive-entry" data-kind="message" data-state={message.state} data-testid={`sent-message-${message.id}`}>
      <header className="proactive-entry-head">
        {title === null
          ? <span className="proactive-entry-kind">A session no longer in Apiary</span>
          : <button type="button" className="proactive-entry-session" title={title} onClick={() => { open(sessionId) }}>{title}</button>}
        <time className="proactive-entry-time" dateTime={new Date(message.at).toISOString()}>{formatMessageTime(message.at)}</time>
      </header>
      <p className="proactive-entry-text">{message.line}</p>
      <p className="proactive-offer-state">{whatBecame(message)}</p>
    </article>
  )
}

/** The messages Regent sent to sessions and what became of each; nothing when it sent none. */
export function SentMessages({ messages }: { messages: readonly RegentMessage[] }): JSX.Element | null {
  const openSession = useOpenSession()
  if (messages.length === 0) return null
  return (
    <section className="proactive-list" aria-label="Messages to sessions" data-testid="sent-messages">
      <h3 className="proactive-section-head">Messages to sessions</h3>
      {messages.map((m) => <Message key={m.id} message={m} open={openSession} />)}
    </section>
  )
}
