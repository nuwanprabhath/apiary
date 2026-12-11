import type { JSX } from 'react'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { Modal } from '../../ui/Modal'

/** Asked when the Settings dialog is closed without Save while a section holds an unsaved edit. */
export function DiscardEditsDialog({ section, onKeep, onDiscard }: { section: string; onKeep: () => void; onDiscard: () => void }): JSX.Element {
  return (
    <ErrorBoundary label="This dialog">
      <Modal
        testId="settings-discard-dialog"
        titleId="settings-discard-title"
        onClose={onKeep}
        initialFocusSelector='[data-testid="settings-discard-keep"]'
      >
        <h2 id="settings-discard-title">Discard unsaved changes in {section}?</h2>
        <p>What you typed there has not been saved.</p>
        <div className="modal-actions">
          <button className="btn" data-testid="settings-discard-keep" onClick={onKeep}>Keep editing</button>
          <button className="btn danger" data-testid="settings-discard-confirm" onClick={onDiscard}>Discard</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}
