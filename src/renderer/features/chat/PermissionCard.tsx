import { type JSX, type RefObject, useEffect, useRef, useState } from 'react'
import type { ChatDecision, ChatPermissionRequest, PermissionOption } from '@shared/domain/chat'
import { describeTool } from '@shared/chatTimeline'
import { OPTION_MEANS } from '@shared/permissionOptions'
import { ASK_USER_QUESTION, isAskInput } from '@shared/askQuestion'
import { focusAskedFor, focusUnlessTyping } from '../../ui/focusUnlessTyping'
import { QuestionCard } from './QuestionCard'
import { useAgentName } from '../../ui/message/MessageRow'

/**
 * Claude asking to use a tool, in the conversation where it asked — the extension's permission
 * prompt. "Yes", "Yes, don't ask again" (when Claude offered a rule for it), or "No" with an
 * optional note telling Claude what to do instead. The first button takes focus, so Enter allows,
 * unless you are typing: the card can arrive at any moment, and the Enter meant to send your message
 * must not approve a tool. Then it is announced (`role="alert"`) and reached with Tab instead.
 *
 * An agent that sends its own choices has those as the buttons, in its words.
 */
export function PermissionCard(
  { request, onDecide }: { request: ChatPermissionRequest; onDecide: (decision: ChatDecision) => void },
): JSX.Element {
  if (request.toolName === ASK_USER_QUESTION && isAskInput(request.input)) return <QuestionCard request={request} onDecide={onDecide} />
  return <ToolPermissionCard request={request} onDecide={onDecide} />
}

function ToolPermissionCard(
  { request, onDecide }: { request: ChatPermissionRequest; onDecide: (decision: ChatDecision) => void },
): JSX.Element {
  const agent = useAgentName()
  const described = describeTool(request.toolName, request.input)
  const [denying, setDenying] = useState(false)
  const [reason, setReason] = useState('')
  const refusal = request.options?.find((o) => o.kind === 'reject-once') ?? null
  const refuse = (): void => {
    onDecide(refusal === null ? { behavior: 'deny', message: reason } : { behavior: 'choose', optionId: refusal.id, message: reason })
  }

  return (
    <div className="chat-permission" data-testid="chat-permission" role="alert" aria-label={`Allow ${request.toolName}?`}>
      <div>
        Allow <strong>{request.toolName}</strong>{request.description !== '' ? ` — ${request.description}` : ''}?
      </div>
      <pre className="chat-io-text chat-permission-input">{described.input}</pre>
      {request.terms !== undefined && request.terms.length > 0 && (
        <div className="chat-permission-term" data-testid="chat-permission-term">{request.terms.join('\n')}</div>
      )}
      {denying ? (
        <form
          className="chat-permission-deny"
          onSubmit={(e) => { e.preventDefault(); refuse() }}
        >
          <input
            className="chat-permission-reason"
            data-testid="chat-permission-reason"
            ref={focusAskedFor}
            placeholder={`Tell ${agent} what to do instead (optional)`}
            value={reason}
            onChange={(e) => { setReason(e.target.value) }}
          />
          <button type="submit" className="btn danger small" data-testid="chat-permission-deny-send">{refusal?.label ?? 'No'}</button>
        </form>
      ) : request.options === undefined
        ? <PlainButtons canAlwaysAllow={request.canAlwaysAllow} onDecide={onDecide} onRefuse={() => { setDenying(true) }} />
        : <OptionButtons options={request.options} onDecide={onDecide} onRefuse={() => { setDenying(true) }} />}
    </div>
  )
}

interface ButtonsProps { onDecide: (decision: ChatDecision) => void; /** Asks for the note first. */ onRefuse: () => void }

function useFirstFocus(): RefObject<HTMLButtonElement | null> {
  const ref = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { focusUnlessTyping(ref.current) }, [])
  return ref
}

function PlainButtons({ canAlwaysAllow, onDecide, onRefuse }: ButtonsProps & { canAlwaysAllow: boolean }): JSX.Element {
  const allowRef = useFirstFocus()
  return (
    <div className="chat-permission-actions">
      <button ref={allowRef} className="btn primary small" data-testid="chat-permission-allow" onClick={() => { onDecide({ behavior: 'allow' }) }}>
        Yes
      </button>
      {canAlwaysAllow && (
        <button className="btn small" data-testid="chat-permission-always" onClick={() => { onDecide({ behavior: 'allow', always: true }) }}>
          Yes, don&apos;t ask again
        </button>
      )}
      <button className="btn small" data-testid="chat-permission-deny" onClick={onRefuse}>No…</button>
    </div>
  )
}

/** The agent's choices. Only one that allows once is ever in front: none, when it is not clear which that is. */
function OptionButtons({ options, onDecide, onRefuse }: ButtonsProps & { options: readonly PermissionOption[] }): JSX.Element {
  const once = options.filter((o) => o.kind === 'allow-once')
  const first = once.length === 1 ? once[0] : undefined
  const firstRef = useFirstFocus()
  const refusal = options.find((o) => o.kind === 'reject-once')
  const unknown = options.filter((o) => o.kind === 'unknown').map((o) => `“${o.label}”`)
  return (
    <>
      {unknown.length > 0 && (
        <div className="chat-permission-term" data-testid="chat-permission-unknown">Apiary does not know what {unknown.join(' or ')} allows.</div>
      )}
      <div className="chat-permission-actions chat-permission-options">
        {options.map((o) => (
          <button
            key={o.id}
            ref={o === first ? firstRef : undefined}
            className={o === first ? 'btn primary small' : 'btn small'}
            data-testid="chat-permission-option"
            data-kind={o.kind}
            title={OPTION_MEANS[o.kind]}
            onClick={() => { if (o === refusal) onRefuse(); else onDecide({ behavior: 'choose', optionId: o.id }) }}
          >
            {o.label}
          </button>
        ))}
        {refusal === undefined && <button className="btn small" data-testid="chat-permission-deny" onClick={onRefuse}>No…</button>}
      </div>
    </>
  )
}
