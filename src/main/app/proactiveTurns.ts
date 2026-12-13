import type { ResidentTurnOrigin } from '@shared/domain/residents'

/**
 * Pairs the engine's wakes with the turns that answer them. The engine counts a wake when its message is
 * written and wants one `turnEnded` for each; claude may take several messages into one turn, and a turn
 * claude opens itself after a background task reports the last origin without any wake of the engine's.
 * So each ended proactive turn owes the engine as many `turnEnded` as wakes it carried, and no more.
 */
export class WakeTurns {
  private pending = 0

  constructor(private readonly endTurn: () => void) {}

  /** Counts the wake before its message is written, so a quick turn end cannot come first; a failed write is not a wake. */
  async wake(send: () => Promise<void>): Promise<void> {
    this.pending += 1
    try {
      await send()
    } catch (e) {
      this.pending -= 1
      throw e
    }
  }

  /** A turn of Regent's ended with this origin. */
  ended(origin: ResidentTurnOrigin): void {
    if (origin !== 'proactive') return
    const carried = this.pending
    this.pending = 0
    for (let i = 0; i < carried; i++) this.endTurn()
  }
}
