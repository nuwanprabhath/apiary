import type { NoStdinLoginShell } from '../exec/spawnLoginShell'

/** The `claude -p` programs that run for one answer, so that none outlives Apiary and goes on using the person's plan. */
export class ClaudeRuns {
  private readonly running = new Set<NoStdinLoginShell>()
  private closed = false

  /** Asked before one starts. */
  requireOpen(): void { if (this.closed) throw new Error('Apiary is closing') }

  /** Kept until it has gone, also when nobody waits for its answer any more. */
  add(program: NoStdinLoginShell): void {
    this.running.add(program)
    void program.exited.then(() => { this.running.delete(program) })
  }

  async close(): Promise<void> {
    this.closed = true
    await Promise.all([...this.running].map((program) => program.stop(500)))
  }
}
