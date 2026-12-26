/** Processes started for one answer, which no chat and no terminal holds: one holder per agent, closed with Apiary. */
import { APIARY_CLOSING } from './words'

interface Stoppable { stop(): Promise<void> }

export class ShortLivedRuns {
  private readonly running = new Set<Stoppable>()
  private closing = false

  /** Starts a process for `ask` and ends it, whatever becomes of the answer. */
  async use<P extends Stoppable, T>(start: () => P | Promise<P>, ask: (process: P) => Promise<T>): Promise<T> {
    if (this.closing) throw new Error(APIARY_CLOSING)
    const started = Promise.resolve(start())
    // Held from the first, so that closing also ends one whose command is still being worked out.
    const run: Stoppable = { stop: async () => { await started.then((process) => process.stop(), () => {}) } }
    this.running.add(run)
    try {
      return await ask(await started)
    } finally {
      await run.stop()
      this.running.delete(run)
    }
  }

  /** Ends every one, and lets none start after. */
  async stop(): Promise<void> {
    this.closing = true
    await Promise.all([...this.running].map((process) => process.stop()))
  }
}
