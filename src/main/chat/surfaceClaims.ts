/**
 * Which surface each session is being opened on. A start waits many times (the look at what runs, the last chat's end),
 * so it says so before its first wait, and a start on the other surface is refused until it is done.
 */
import type { SessionId } from '@shared/domain/ids'

export type Surface = 'chat' | 'terminal'

export class SurfaceClaims {
  /** `starts`: two windows may ask for the same surface at once. */
  private readonly claims = new Map<SessionId, { surface: Surface; starts: number }>()

  isOpening(sessionId: SessionId, surface: Surface): boolean { return this.claims.get(sessionId)?.surface === surface }

  /** Runs `open` with the session kept for `surface`; refuses while it is being opened on the other one. */
  async during<T>(sessionId: SessionId, surface: Surface, open: () => Promise<T>): Promise<T> {
    const claim = this.claims.get(sessionId) ?? { surface, starts: 0 }
    if (claim.surface !== surface) throw new Error(`This session's ${claim.surface} is being opened. Try again once it has started.`)
    claim.starts++
    this.claims.set(sessionId, claim)
    try {
      return await open()
    } finally {
      claim.starts--
      if (claim.starts === 0) this.claims.delete(sessionId)
    }
  }
}
