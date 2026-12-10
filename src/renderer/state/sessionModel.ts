import type { SessionId } from '@shared/domain/ids'
import type { SessionModel } from '@shared/chatTimeline'
import { createLocalStore } from './createLocalStore'

const store = createLocalStore<ReadonlyMap<SessionId, SessionModel>>(new Map())

/**
 * Records the model a session's transcript says it last ran on. The transcript view reads the file;
 * the message box, which does not, shows this while the session runs in its terminal.
 */
export function noteSessionModel(sessionId: SessionId, model: SessionModel | null): void {
  const current = store.get().get(sessionId)
  if (current?.model === model?.model && current?.effort === model?.effort) return
  store.set((all) => {
    const next = new Map(all)
    if (model === null) next.delete(sessionId)
    else next.set(sessionId, model)
    return next
  })
}

/** The model a session's file last recorded, or null before its transcript has been read. */
export function useSessionModel(sessionId: SessionId): SessionModel | null {
  return store.useStore((m) => m.get(sessionId) ?? null)
}
