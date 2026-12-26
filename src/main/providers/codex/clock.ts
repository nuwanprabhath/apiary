/** The two waits of a turn: for Codex to say something, and for it to stop when it was told to. */
const HUSH_LIMIT_MS = 20_000
const STOP_LIMIT_MS = 5_000

export class TurnClock {
  private quietTimer: NodeJS.Timeout | null = null
  private stopTimer: NodeJS.Timeout | null = null

  /** Starts the wait for a sign of life again; null: there is nothing to wait for. */
  watch(quiet: (() => void) | null): void {
    if (this.quietTimer !== null) clearTimeout(this.quietTimer)
    this.quietTimer = quiet === null ? null : setTimeout(quiet, HUSH_LIMIT_MS)
  }

  /** `late` is called when the turn has not ended in time. A second Stop does not put it off. */
  stopping(late: () => void): void {
    this.stopTimer ??= setTimeout(late, STOP_LIMIT_MS)
  }

  clear(): void {
    this.watch(null)
    if (this.stopTimer !== null) clearTimeout(this.stopTimer)
    this.stopTimer = null
  }
}
