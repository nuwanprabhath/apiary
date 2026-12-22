import type { SessionStore } from '../store/sessionStore'

/** A session's title for a menu line: its own, else its first prompt; null for an unknown id. */
export function sessionTitleFrom(store: Pick<SessionStore, 'getSession'>): (sessionId: string) => string | null {
  return (sessionId) => {
    const found = store.getSession(sessionId)
    return found === null ? null : found.title ?? found.firstPrompt ?? null
  }
}
