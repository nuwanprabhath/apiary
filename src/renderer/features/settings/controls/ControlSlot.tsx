import type { JSX, ReactNode } from 'react'

/** A search result's control at the end of its row; `note` is what using it came back with, on a line under both. */
export function ControlSlot({ children, note = null }: { children: ReactNode; note?: ReactNode }): JSX.Element {
  return (
    <>
      <span className="settings-row-control settings-result-control">{children}</span>
      {note !== null && <span className="settings-help settings-result-note" role="status">{note}</span>}
    </>
  )
}
