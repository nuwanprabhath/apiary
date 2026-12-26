import { type Dispatch, useCallback } from 'react'
import type { SessionNode } from '@shared/types'
import type { DialogRequest } from '../features/dialogs/useDialogs'
import type { WorkspaceAction } from '../features/workspace/workspaceReducer'
import { useWorkspaceStore } from '../features/workspace/workspaceContext'
import { findResumeConflict, moveSession, removeSession, resumeSession } from '../state/sessions'
import type { useNotifications } from '../ui/notifications'

interface Deps {
  dispatch: Dispatch<WorkspaceAction>
  notifyError: ReturnType<typeof useNotifications>['notifyError']
  openDialog: (request: DialogRequest) => void
  unpin: (sessionId: string) => void
}

/**
 * Resuming, removing and moving a session. Handlers every pane receives read the workspace through the
 * store when they run, not through a render's closure: one that closed over `resumed` got a new
 * identity on every change to it and re-rendered every pane.
 */
export function useResumeCommands({ dispatch, notifyError, openDialog, unpin }: Deps) {
  const store = useWorkspaceStore()

  const startResume = useCallback(async (session: SessionNode, anyway = false) => {
    try {
      await resumeSession(session.sessionId, store.getState().ptyOverrides.get(session.sessionId) ?? null, anyway)
      dispatch({ type: 'resumed/add', key: session.sessionId })
      dispatch({ type: 'tab/showView', key: session.sessionId, view: 'terminal' })
    } catch (e) {
      notifyError(e, 'Could not resume this session')
    }
  }, [notifyError, dispatch, store])

  const confirmDelete = useCallback(async (target: SessionNode, anyway = false) => {
    try {
      const asked = await removeSession(target.sessionId, anyway)
      if (asked !== null) { openDialog({ kind: 'notChecked', request: { ...asked, session: target, toPath: null } }); return }
      dispatch({ type: 'session/removed', sessionId: target.sessionId })
      unpin(target.sessionId)
    } catch (e) {
      notifyError(e, 'Could not remove this session')
    }
  }, [notifyError, unpin, dispatch, openDialog])

  const confirmMove = useCallback(async (session: SessionNode, toPath: string, anyway = false) => {
    try {
      const asked = await moveSession(session.sessionId, toPath, anyway)
      if (asked !== null) openDialog({ kind: 'notChecked', request: { ...asked, session, toPath } })
    } catch (e) {
      notifyError(e, 'Could not move session')
    }
  }, [notifyError, openDialog])

  const onResume = useCallback(async (session: SessionNode) => {
    if (store.getState().resumed.has(session.sessionId)) {
      dispatch({ type: 'tab/showView', key: session.sessionId, view: 'terminal' })
      return
    }
    try {
      const existing = await findResumeConflict(session.sessionId)
      if (existing !== null) { openDialog({ kind: 'conflict', session, conflict: existing }); return }
      await startResume(session)
    } catch (e) {
      // Callers `void` this, so name the failure here rather than leave the generic window-level error.
      notifyError(e, 'Could not resume this session')
    }
  }, [store, startResume, dispatch, notifyError, openDialog])

  /**
   * Resume for the composer: resolves only once there is a process to type into.
   *
   * Distinct from `onResume` above, which is free to hand off to the conflict dialog and return
   * having started nothing. A composer that sent as soon as *that* resolved would be typing into a
   * session the user has not yet agreed to open. Here a conflict is a refusal, stated as one.
   */
  const resumeAndWait = useCallback(async (session: SessionNode) => {
    if (store.getState().resumed.has(session.sessionId)) return
    const existing = await findResumeConflict(session.sessionId)
    if (existing !== null) {
      openDialog({ kind: 'conflict', session, conflict: existing })
      throw new Error('This session is already running elsewhere — choose how to open it first.')
    }
    await resumeSession(session.sessionId, store.getState().ptyOverrides.get(session.sessionId) ?? null)
    dispatch({ type: 'resumed/add', key: session.sessionId })
    dispatch({ type: 'tab/showView', key: session.sessionId, view: 'terminal' })
  }, [store, dispatch, openDialog])

  return { startResume, confirmDelete, confirmMove, onResume, resumeAndWait }
}
