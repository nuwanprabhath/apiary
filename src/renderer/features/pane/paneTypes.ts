import type { PtyId, SessionProvider } from '@shared/domain/ids'
import type { ActivityStatus } from '@shared/activity'
import type { WorkspaceState } from '../workspace'
/** Everything a pending (not yet resolved) new session needs to render as a tab. */
/** `inChat`: opens on its Chat tab, a first-message box over the terminal (`PendingSession.inChat`). */
export interface PendingTabInfo { ptyId: PtyId; cwd: string; label: string; inChat: boolean }

export interface SessionTabView {
  key: string
  label: string
  /** A session started from "+" that hasn't produced its JSONL yet, shown the way the sidebar
   *  shows it so the two agree while it resolves. */
  isPending: boolean
  /** What the session is doing now, from the same store the Active section reads. */
  activity: ActivityStatus
  /** The branch, else the folder's name, shown beside the title in the tab list; absent when unknown. */
  hint?: string
}

/** The agent behind a tab, by its key; Claude until the window knows the session. */
export function tabProvider(state: WorkspaceState, key: string): SessionProvider {
  return state.openSessions.get(key)?.provider ?? state.pending.get(key)?.provider ?? 'claude'
}
