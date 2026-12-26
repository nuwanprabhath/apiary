import { type JSX, useEffect, useState } from 'react'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { agentText, PROVIDERS } from '@shared/providers'
import type { SessionNode } from '@shared/types'
import { mayBeOpenElsewhere } from '../../state/sessions'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { Modal } from '../../ui/Modal'
import { NameText } from '../../ui/NameText'

/** Where the conversation stays on disk, in words that follow "it stays on disk". */
function WhereKept({ provider }: { provider: ProviderId }): JSX.Element {
  const { label, historyFolder } = PROVIDERS[provider].text
  return historyFolder === null ? <>where {label} keeps its conversations</> : <>in <code>{historyFolder}</code></>
}

/** Main refuses a session it knows is open. A program that does not say which one it has open is for the person to know. */
function useMayBeOpen(sessionId: SessionId): boolean {
  const [mayBe, setMayBe] = useState(false)
  useEffect(() => {
    let live = true
    void mayBeOpenElsewhere(sessionId).then((answer) => { if (live) setMayBe(answer) })
    return () => { live = false }
  }, [sessionId])
  return mayBe
}

interface Props {
  session: SessionNode
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteSessionDialog({ session, onCancel, onConfirm }: Props): JSX.Element {
  const mayBeOpen = useMayBeOpen(session.sessionId)
  const { label } = agentText(session.provider)
  return (
    // Without this a render crash falls through to the root boundary, which replaces the whole
    // window — panes and terminals included. Every other dialog wraps itself the same way.
    <ErrorBoundary label="This dialog">
      <Modal
        testId="delete-session-dialog"
        titleId="delete-session-title"
        onClose={onCancel}
        // A destructive confirm defaults to the safe answer: landing on "Remove" would
        // make a stray Enter — muscle memory from dismissing the last thing that popped up — delete
        // the session instead of doing nothing.
        initialFocusSelector='[data-testid="delete-session-cancel"]'
      >
        <h2 id="delete-session-title">Remove this session?</h2>
        <p>
          <strong><NameText text={session.title} /></strong> will no longer appear in Apiary. {session.provider === 'unknown'
            // Apiary's own copy goes whole: this build cannot cut it to its head (`SessionActions.removeSession`).
            ? "If Apiary kept a copy of the conversation, that copy is deleted and cannot be brought back. What the session's own agent keeps is not touched."
            : <>The conversation itself is not deleted — it stays on disk <WhereKept provider={session.provider} />, and this session can
              be brought back later from <strong>File &gt; Import Sessions</strong>.</>}
        </p>
        {mayBeOpen && (
          <p data-testid="delete-session-may-be-open">
            {label} is also running somewhere else, and does not say which conversation it has open. If it is this one, close
            it there first.
          </p>
        )}
        <div className="modal-actions">
          <button className="btn" data-testid="delete-session-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn danger" data-testid="delete-session-confirm" onClick={onConfirm}>Remove</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}
