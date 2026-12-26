import { useCallback } from 'react'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import type { SessionStart } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { lastPathSegment } from '@shared/text'
import type { NewSessionInfo } from '@shared/types'
import type { usePendingSessions } from '../features/workspace/usePendingSessions'
import { remoteHost } from '../state/windowParams'
import { useProviders } from '../state/providersStore'
import { treeStore } from '../state/treeStore'
import { forkSession as forkSessionCommand, startSessionInPickedFolder, startSessionInProject } from '../state/sessions'
import type { useNotifications } from '../ui/notifications'
import { useOpensInChat } from '../state/agentSettings'
import { useStartNotice } from './useStartNotice'

type Notifications = ReturnType<typeof useNotifications>

interface Deps {
  addPending: ReturnType<typeof usePendingSessions>['addPending']
  notify: Notifications['notify']
  notifyError: Notifications['notifyError']
  requestFolder: (start?: SessionStart) => Promise<NewSessionInfo | null>
  rememberCreatedWorktree: (folder: string, cwd: string) => void
}

const startingIn = (agent: ProviderId, folder: string): string => `Starting ${PROVIDERS[agent].text.label} in ${lastPathSegment(folder)}…`

/**
 * Every way a brand-new session (a fresh one, a fork, one in a picked folder or a new worktree)
 * becomes a pending tab. Each reloads the tree first so `addPending` can tell the new session from
 * the ones that already existed.
 */
export function useSessionStarters({ addPending, notify, notifyError, requestFolder, rememberCreatedWorktree }: Deps) {
  const { defaultProvider } = useProviders()
  const startNotice = useStartNotice()
  // Asked for a fresh session only: a fork has a conversation already, which its terminal shows.
  const opensInChat = useOpensInChat()
  const onNewSession = useCallback(async (path: string, start?: SessionStart) => {
    const agent = start?.provider ?? defaultProvider
    const opened = startNotice(agent, startingIn(agent, path))
    try {
      const [info, nodes] = await Promise.all([
        startSessionInProject(path, ...(start === undefined ? [] : [start])),
        treeStore.reloadNow(),
      ])
      addPending(info, nodes, { inChat: opensInChat(agent), opened })
    } catch (e) {
      opened()
      notifyError(e, 'Could not start a new session')
    }
  }, [addPending, notifyError, opensInChat, startNotice, defaultProvider])

  /** Opens the tab of a session that main has started, saying so for as long as its tab takes. */
  const openStarted = useCallback(async (info: NewSessionInfo) => {
    const opened = startNotice(info.provider, startingIn(info.provider, info.cwd))
    try {
      addPending(info, await treeStore.reloadNow(), { inChat: opensInChat(info.provider), opened })
    } catch (e) {
      opened()
      throw e
    }
  }, [addPending, startNotice, opensInChat])

  // The fork has no session id until Claude writes the JSONL, so it goes through the pending
  // bookkeeping; `titleOverride` is applied as a rename on resolve, so the fork and its original
  // are never two rows with the same name.
  const forkSession = useCallback(async (sessionId: SessionId) => {
    const agent = treeStore.findSessionById(sessionId)?.provider ?? null
    const opened = startNotice(agent === 'unknown' ? null : agent, 'Forking this session…')
    try {
      const [info, nodes] = await Promise.all([
        forkSessionCommand(sessionId),
        treeStore.reloadNow(),
      ])
      addPending(info, nodes, { titleOverride: info.label, after: sessionId, opened })
    } catch (e) {
      opened()
      notifyError(e, 'Could not fork this session')
    }
  }, [addPending, notifyError, startNotice])

  /** Resolves the new session's folder, so the sidebar can file it into the group it came from. */
  const onNewSessionInPickedFolder = useCallback(async (start?: SessionStart): Promise<string | null> => {
    try {
      // The native picker would open on the work machine's screen, so a remote window browses it in-app.
      const asked: [start?: SessionStart] = start === undefined ? [] : [start]
      const info = await (remoteHost() === null ? startSessionInPickedFolder(...asked) : requestFolder(...asked))
      if (info === null) return null
      await openStarted(info)
      return info.cwd
    } catch (e) {
      notifyError(e, 'Could not start a new session')
      return null
    }
  }, [openStarted, notifyError, requestFolder])

  const onWorktreeCreated = useCallback(async (info: NewSessionInfo, folder: string, made: boolean) => {
    rememberCreatedWorktree(folder, info.cwd)
    if (made) notify({ message: `Worktree created at ${info.cwd}` })
    try {
      await openStarted(info)
    } catch (e) {
      notifyError(e, 'Could not open the new worktree\'s session')
    }
  }, [openStarted, notify, notifyError, rememberCreatedWorktree])

  const onFolderSessionStarted = useCallback(async (info: NewSessionInfo) => {
    try {
      await openStarted(info)
    } catch (e) {
      notifyError(e, 'Could not open the new session')
    }
  }, [openStarted, notifyError])

  const onSessionStarted = useCallback((info: NewSessionInfo) => {
    void treeStore.current().then((nodes) => { addPending(info, nodes) })
      .catch((e: unknown) => { notifyError(e, 'Could not open that session') })
  }, [addPending, notifyError])

  return {
    onNewSession, forkSession, onNewSessionInPickedFolder, onWorktreeCreated, onFolderSessionStarted,
    onSessionStarted,
  }
}
