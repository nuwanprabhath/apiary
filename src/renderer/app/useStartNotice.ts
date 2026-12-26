import { useCallback } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { useNotifications } from '../ui/notifications'

/** A start quicker than this says nothing: its tab is the answer. */
const QUIET_MS = 400
/** Long past any real start, so the notice does not claim forever that one is under way. */
const GIVE_UP_MS = 180_000

export type StartNotice = (agent: ProviderId | null, message: string, quietMs?: number) => () => void

/** Says in the corner that something is starting, until the returned function is called. */
export function useStartNotice(): StartNotice {
  const { notify, dismiss } = useNotifications()
  return useCallback((agent, message, quietMs = QUIET_MS) => {
    let id: string | null = null
    const show = (): void => { id = notify({ kind: 'progress', agent, message, timeoutMs: GIVE_UP_MS }) }
    if (quietMs === 0) { show(); return () => { if (id !== null) dismiss(id) } }
    const timer = setTimeout(show, quietMs)
    return () => { clearTimeout(timer); if (id !== null) dismiss(id) }
  }, [notify, dismiss])
}
