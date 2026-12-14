import { type JSX, useEffect, useState } from 'react'
import { Modal } from '../../ui/Modal'
import { confirmWindowClose, onWindowCloseRequested } from '../../state/windowChrome'
import { surface } from '../../state/policy'
import { DialogBoundary } from './DialogBoundary'

/**
 * Asked when a window with two tabs or more is closed by its X or Cmd+W (main holds the close,
 * `asksBeforeClosing`), as a browser asks. The safe answer has focus, so an Enter out of habit
 * keeps the window.
 */
export function WindowCloseDialogHost(): JSX.Element | null {
  const [tabs, setTabs] = useState<number | null>(null)
  useEffect(() => onWindowCloseRequested(setTabs), [])
  if (tabs === null) return null
  const cancel = (): void => { setTabs(null) }
  return (
    <DialogBoundary onClose={cancel}>
      <WindowCloseDialog tabs={tabs} onCancel={cancel} />
    </DialogBoundary>
  )
}

function WindowCloseDialog({ tabs, onCancel }: { tabs: number; onCancel: () => void }): JSX.Element {
  const [dontAsk, setDontAsk] = useState(false)
  const close = (): void => {
    onCancel()
    surface(confirmWindowClose(dontAsk), 'Could not close the window')
  }
  return (
    <Modal
      testId="window-close-dialog"
      titleId="window-close-title"
      onClose={onCancel}
      initialFocusSelector='[data-testid="window-close-cancel"]'
    >
      <h2 id="window-close-title">Close this window and its {tabs} tabs?</h2>
      <p>
        To get it back with its tabs and columns, use File → Reopen Closed Window.
      </p>
      <div className="modal-actions">
        <label className="window-close-dont-ask">
          <input
            type="checkbox"
            data-testid="window-close-dont-ask"
            checked={dontAsk}
            onChange={(e) => { setDontAsk(e.target.checked) }}
          />
          Don&apos;t ask again
        </label>
        <button className="btn" data-testid="window-close-cancel" onClick={onCancel}>Cancel</button>
        <button className="btn danger" data-testid="window-close-confirm" onClick={close}>Close window</button>
      </div>
    </Modal>
  )
}
