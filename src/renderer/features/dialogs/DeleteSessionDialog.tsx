import type { JSX, ReactNode } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import type { SessionNode } from '@shared/types'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { Modal } from '../../ui/Modal'
import { NameText } from '../../ui/NameText'

/** Where the conversation stays on disk, in words that follow "it stays on disk". */
const WHERE_KEPT: Record<ProviderId, ReactNode> = {
  claude: <>in <code>~/.claude/projects</code></>,
  antigravity: `where ${PROVIDER_TEXT.antigravity.label} keeps its conversations`,
  codex: `where ${PROVIDER_TEXT.codex.label} keeps its conversations`,
}

interface Props {
  session: SessionNode
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteSessionDialog({ session, onCancel, onConfirm }: Props): JSX.Element {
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
          <strong><NameText text={session.title} /></strong> will no longer appear in Apiary. The conversation itself is
          not deleted — it stays on disk {WHERE_KEPT[session.provider]}, and this session can
          be brought back later from <strong>File &gt; Import Claude Sessions</strong>.
        </p>
        <div className="modal-actions">
          <button className="btn" data-testid="delete-session-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn danger" data-testid="delete-session-confirm" onClick={onConfirm}>Remove</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}
