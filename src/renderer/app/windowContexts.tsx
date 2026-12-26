import type { JSX, ReactNode } from 'react'
import { DialogOpenContext, type DialogRequest } from '../features/dialogs/useDialogs'
import { LayoutContext, type LayoutActions, type LayoutState, LayoutStateContext } from '../features/layout/layoutContext'

/** The contexts every part of a window reads: the dialog opener and the layout's actions and state. */
export function WindowContextProvider({ openDialog, layoutActions, layoutState, children }: {
  openDialog: (request: DialogRequest) => void
  layoutActions: LayoutActions
  layoutState: LayoutState
  children: ReactNode
}): JSX.Element {
  return (
    <DialogOpenContext value={openDialog}>
      <LayoutContext value={layoutActions}>
        <LayoutStateContext value={layoutState}>{children}</LayoutStateContext>
      </LayoutContext>
    </DialogOpenContext>
  )
}
