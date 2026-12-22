import type { Routine } from '@shared/domain/proactive'

/**
 * The wakes asked for whose turn has not ended, and the routine marker. The marker is trusted only while the
 * routine's own wake is the one in flight, and never outlives a `quiet`.
 */
export class WakesInFlight {
  private count = 0
  private marker: Routine | null = null
  /** How often `quiet` ran: what was asked for before the last one is not held on to after it. */
  private quieted = 0

  /** The routine whose turn is running; null when another turn may overlap it. */
  get routine(): Routine | null { return this.count === 1 ? this.marker : null }

  /** Whether `quiet` ran since this was called. */
  untilQuiet(): () => boolean {
    const at = this.quieted
    return () => at !== this.quieted
  }

  /** The running routine's turn loses what its routine allowed; the count still falls as turns end, so a routine woken meanwhile sees the overlap. */
  quiet(): void {
    this.quieted += 1
    this.marker = null
  }

  /**
   * A wake is about to be sent, and may wait for another turn to end. Any wake clears the marker; the returned
   * function, called once Regent has it, sets a routine's own when it is the one in flight. A failed one has `ended`.
   */
  begin(routine: Routine | null): () => void {
    const over = this.untilQuiet()
    this.marker = null
    this.count += 1
    return () => { if (routine !== null && this.count === 1 && !over()) this.marker = routine }
  }

  /** The turn of one wake has ended, or the wake was never given. */
  ended(): void {
    this.count = Math.max(0, this.count - 1)
    if (this.count === 0) this.marker = null
  }
}
