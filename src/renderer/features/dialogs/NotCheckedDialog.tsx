import type { JSX } from 'react'
import type { NotChecked } from '@shared/domain/session'
import type { SessionNode } from '@shared/types'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { Modal } from '../../ui/Modal'
import { NameText } from '../../ui/NameText'

/** A Remove, or a move to `toPath`, that Apiary did not do because it cannot tell whether the session runs elsewhere. */
export interface NotCheckedRequest extends NotChecked { session: SessionNode; toPath: string | null }

interface Props {
  request: NotCheckedRequest
  onCancel: () => void
  onAnyway: () => void
}

export function NotCheckedDialog({ request: { session, toPath, notChecked }, onCancel, onAnyway }: Props): JSX.Element {
  const verb = toPath === null ? 'Remove' : 'Move'
  return (
    // Confines a render fault to this dialog instead of the whole window.
    <ErrorBoundary label="This dialog">
      <Modal
        testId="not-checked-dialog" titleId="not-checked-title" onClose={onCancel}
        initialFocusSelector='[data-testid="not-checked-cancel"]'
      >
        <h2 id="not-checked-title">{verb} without checking?</h2>
        <p><strong><NameText text={session.title} /></strong></p>
        <p>{notChecked}</p>
        <p>If it is open somewhere, close it there first{toPath === null ? '' : ', or its history can split in two'}.</p>
        <div className="modal-actions">
          <button className="btn" data-testid="not-checked-cancel" onClick={onCancel}>Cancel</button>
          <button className={toPath === null ? 'btn danger' : 'btn primary'} data-testid="not-checked-anyway" onClick={onAnyway}>{verb} anyway</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}
