import type { ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { SessionStore } from '../store/sessionStore'

/**
 * Sessions a chat made: one it moved onto with `/clear`, a fork, or one whose agent picked its id. They
 * belong in the library as much as the session they continue, but a folder without auto-import would
 * otherwise leave them undiscovered-only.
 */
export class ChatAdoptions {
  /** Waiting for their file to be scanned. */
  private readonly waiting = new Set<SessionId>()
  /** Adopted already: every later state of that chat still names the session it left, and an
   *  adoption must not undo the user archiving the session afterwards. */
  private readonly adopted = new Set<SessionId>()

  constructor(private readonly store: Pick<SessionStore, 'getSession' | 'setImported'>) {}

  add(sessionId: SessionId): void { this.waiting.add(sessionId) }

  heard(state: ChatState): void {
    if (state.previousSessionId !== null && !this.adopted.has(state.sessionId)) this.waiting.add(state.sessionId)
  }

  /** Makes those whose file has been scanned part of the library. */
  adopt(): void {
    for (const id of [...this.waiting]) {
      if (this.store.getSession(id) === null) continue
      this.store.setImported([id], true)
      this.waiting.delete(id)
      this.adopted.add(id)
    }
  }
}
