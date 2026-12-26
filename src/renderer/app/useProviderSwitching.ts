import { useCallback } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { ProviderSwitch, SwitchResult } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { useWorkspaceDispatch, useWorkspaceStore } from '../features/workspace/workspaceContext'
import { findColumnWithTab } from '../state/columns'
import { requestProviderSwitch, switchProvider } from '../state/providerSwitchStore'
import { onceListed } from '../state/sessionArrival'
import { readDraft, writeDraft } from '../state/uiState'
import { describeError } from '../ui/errors'
import { focusUnlessTyping } from '../ui/focusUnlessTyping'
import { useNotifications } from '../ui/notifications'
import { useStartNotice } from './useStartNotice'

/** Frames a new chat box is waited for before giving up on focusing it. */
const FOCUS_FRAMES = 60

/** The chat box of the pane that has the tab, once it is drawn and the closed popup has let go of focus. */
function focusChatBox(columnId: string, frames = 0): void {
  const box = document.getElementById(`session-tabpanel-${columnId}`)?.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')
  if (box !== null && box !== undefined && frames > 1) focusUnlessTyping(box)
  else if (frames < FOCUS_FRAMES) requestAnimationFrame(() => { focusChatBox(columnId, frames + 1) })
}

/**
 * Carries a chat to another agent: says it is starting for as long as that takes, then puts the new
 * chat where the old tab was, with what was left unsent in the old box.
 */
export function useProviderSwitching(): (from: SessionId, to: ProviderSwitch) => void {
  const { notify } = useNotifications()
  const startNotice = useStartNotice()
  const dispatch = useWorkspaceDispatch()
  const store = useWorkspaceStore()
  return useCallback((from: SessionId, to: ProviderSwitch) => {
    const columnOf = (key: SessionId) => findColumnWithTab(store.getState().layout.panes, key)
    const inFrontNow = (): string | null => {
      const { layout, activeColumnId } = store.getState()
      return (layout.panes.find((p) => p.id === activeColumnId) ?? layout.panes[0])?.activeKey ?? null
    }
    const hadTab = columnOf(from) !== null
    const wasInFront = inFrontNow()
    const agent = PROVIDERS[to.provider].text.label
    const started = startNotice(to.provider, `Starting ${agent}. This chat moves to it once it is ready.`, 0)

    const place = ({ session, unsentNote, error }: SwitchResult): void => {
      const id = session.sessionId
      if (error !== null) { started(); notify({ kind: 'error', message: error }) }
      if (id === null) { started(); return }
      onceListed(id, (next) => {
        started()
        const old = columnOf(from)
        if (hadTab && old === null) {
          notify({ message: `The ${agent} chat is ready, in the sidebar.` })
          return
        }
        // Written before the tab changes: the new chat box reads its draft as it mounts.
        writeDraft(id, [unsentNote, readDraft(from)].filter((t) => t !== null && t !== '').join('\n\n'))
        writeDraft(from, '')
        // The person may have gone to another tab meanwhile, which stays in front.
        const inFront = old === null || inFrontNow() === wasInFront
        if (old === null) {
          dispatch({ type: 'session/open', session: next, split: false })
        } else {
          dispatch({ type: 'chat/follow', from, to: next })
          dispatch({ type: 'tab/showView', key: id, view: 'transcript' })
          if (inFront) dispatch({ type: 'tab/focus', key: id })
        }
        const column = inFront ? columnOf(id) : null
        if (column !== null) focusChatBox(column.id)
      })
    }

    switchProvider(from, to).then(place, (e: unknown) => {
      started()
      const error = describeError(e).message
      notify({
        kind: 'error',
        message: `This chat did not move to ${agent}: ${error}`,
        action: { label: 'Back to the note', run: () => { requestProviderSwitch(from, to.provider, { text: to.handover ?? '', error }) } },
      })
    })
  }, [dispatch, store, notify, startNotice])
}
