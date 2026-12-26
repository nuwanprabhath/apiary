import type { SessionId } from '@shared/domain/ids'
import type { NewSessionInfo, SessionNode } from '@shared/types'

/** What the window's dialogs call back with: each a plain handler over the async command behind it. */
export function dialogHandlers(deps: {
  forkSession: (sessionId: SessionId) => Promise<unknown>
  startResume: (session: SessionNode, anyway: boolean) => Promise<unknown>
  confirmDelete: (session: SessionNode, anyway?: boolean) => Promise<unknown>
  confirmMove: (session: SessionNode, toPath: string, anyway?: boolean) => Promise<unknown>
  onWorktreeCreated: (info: NewSessionInfo, folder: string, made: boolean) => Promise<unknown>
  onFolderSessionStarted: (info: NewSessionInfo) => Promise<unknown>
}): {
  onFork: (sessionId: SessionId) => void
  onOpenAnyway: (session: SessionNode) => void
  onConfirmDelete: (session: SessionNode, anyway?: boolean) => void
  onConfirmMove: (session: SessionNode, toPath: string, anyway?: boolean) => void
  onWorktreeCreated: (info: NewSessionInfo, folder: string, made: boolean) => void
  onSessionStarted: (info: NewSessionInfo) => void
} {
  const { forkSession, startResume, confirmDelete, confirmMove, onWorktreeCreated, onFolderSessionStarted } = deps
  return {
    onFork: (id) => { void forkSession(id) },
    onOpenAnyway: (session) => { void startResume(session, true) },
    onConfirmDelete: (session, anyway) => { void confirmDelete(session, anyway) },
    onConfirmMove: (session, toPath, anyway) => { void confirmMove(session, toPath, anyway) },
    onWorktreeCreated: (info, folder, made) => { void onWorktreeCreated(info, folder, made) },
    onSessionStarted: (info) => { void onFolderSessionStarted(info) },
  }
}
