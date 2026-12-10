import { type JSX, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import type { ChatElicitation } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { answerChatElicitation } from '../../state/chatStore'
import { focusUnlessTyping } from '../../ui/focusUnlessTyping'

/**
 * An MCP server asking for input (an elicitation form), in the conversation where it asked, in the
 * permission card's place: both hold up the turn. One text field per property, filled with its
 * default; Accept sends the values, Decline (or Escape) refuses. The first field takes focus unless
 * you are typing, as the permission card's first button does: the form arrives at any moment.
 */
export function ElicitationCard({ sessionId, form }: { sessionId: SessionId; form: ChatElicitation }): JSX.Element {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(form.fields.map((f) => [f.name, f.default])))
  const firstRef = useRef<HTMLInputElement | null>(null)
  const acceptRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { focusUnlessTyping(firstRef.current ?? acceptRef.current) }, [])

  const decline = (): void => { answerChatElicitation(sessionId, form.requestId, { action: 'decline' }) }
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    decline()
  }

  return (
    <form
      className="chat-permission"
      data-testid="chat-elicitation"
      role="alert"
      aria-label={`${form.serverName} asks for input`}
      onKeyDown={onKeyDown}
      onSubmit={(e) => { e.preventDefault(); answerChatElicitation(sessionId, form.requestId, { action: 'accept', content: values }) }}
    >
      <div className="chat-elicitation-server">{form.serverName} asks</div>
      {form.message !== '' && <div className="chat-elicitation-message">{form.message}</div>}
      {form.fields.map((f, i) => (
        <label key={f.name} className="chat-elicitation-field">
          <span className="chat-elicitation-label">{f.title}</span>
          <input
            ref={i === 0 ? firstRef : undefined}
            className="chat-question-other"
            data-testid={`chat-elicitation-field-${f.name}`}
            value={values[f.name] ?? ''}
            onChange={(e) => { setValues((v) => ({ ...v, [f.name]: e.target.value })) }}
          />
        </label>
      ))}
      <div className="chat-permission-actions">
        <button ref={acceptRef} type="submit" className="btn primary small" data-testid="chat-elicitation-accept">Accept</button>
        <button type="button" className="btn small" data-testid="chat-elicitation-decline" onClick={decline}>Decline</button>
      </div>
    </form>
  )
}
