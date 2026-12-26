import { useEffect } from 'react'
import { onChatLifecycle } from '../../state/chatStore'
import { onceListed } from '../../state/sessionArrival'
import { useWorkspaceDispatch } from './workspaceContext'

/**
 * Keeps this window's tabs in step with chats, wherever they were started:
 *
 * - A session that starts as a chat has no terminal claude (main stopped it), so it is no longer
 *   resumed here: its dead terminal goes and Resume comes back.
 * - A chat Claude moved onto a new session (`/clear`) takes its tabs with it once the new session
 *   is in the tree. claude writes that file only with its first message, so this waits on the
 *   tree for as long as the window is open.
 */
export function useChatTakeover(): void {
  const dispatch = useWorkspaceDispatch()
  useEffect(() => {
    const following = new Map<string, () => void>()
    const follow = (from: string, to: string): void => {
      if (following.has(from)) return
      following.set(from, onceListed(to, (node) => {
        following.delete(from)
        dispatch({ type: 'chat/follow', from, to: node })
      }))
    }
    // `chatLifecycle`, not the chat's own push: a background tab shows no chat and is attached to none.
    const unsubscribe = onChatLifecycle((change) => {
      if (change.running) dispatch({ type: 'resumed/remove', key: change.sessionId })
      if (change.previousSessionId !== null) follow(change.previousSessionId, change.sessionId)
    })
    return () => {
      unsubscribe()
      for (const stop of [...following.values()]) stop()
    }
  }, [dispatch])
}
