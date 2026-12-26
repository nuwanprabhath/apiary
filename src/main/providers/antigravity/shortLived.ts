/** The `agy` processes started for one answer, which no chat and no terminal holds. */
import { homedir } from 'node:os'
import { fireAndForget } from '../../log/fireAndForget'
import { startRun } from '../acp/acpProcess'
import type { AgyRun } from './runAgy'

interface Stoppable { stop(): Promise<void> }

export class ShortLivedAgy {
  private readonly running = new Set<Stoppable>()
  private closing = false

  /** Starts a process for `ask` and ends it, whatever becomes of the answer. */
  async use<P extends Stoppable, T>(start: () => P, ask: (process: P) => Promise<T>): Promise<T> {
    if (this.closing) throw new Error('Apiary is closing')
    const process = start()
    this.running.add(process)
    try {
      return await ask(process)
    } finally {
      await process.stop()
      this.running.delete(process)
    }
  }

  /** Rejects with what the program wrote when it fails or takes too long; that text is never logged here. */
  run(timeoutMs: number): AgyRun {
    return (program, args) => this.use(
      () => startRun(program, args, homedir()),
      async (shell) => {
        const written = { out: '', err: '' }
        shell.child.stdout.setEncoding('utf8').on('data', (chunk: string) => { written.out += chunk })
        shell.child.stderr.setEncoding('utf8').on('data', (chunk: string) => { written.err += chunk })
        const timer = setTimeout(() => { fireAndForget(shell.stop(), 'exec') }, timeoutMs)
        const { code, error } = await shell.exited
        clearTimeout(timer)
        if (error === undefined && code === 0) return written.out
        const text = `${written.err}\n${written.out}`.trim()
        throw new Error(text !== '' ? text : error?.message ?? `agy stopped (code ${String(code)})`)
      },
    )
  }

  /** Ends every one, and lets none start after. */
  async stop(): Promise<void> {
    this.closing = true
    await Promise.all([...this.running].map((process) => process.stop()))
  }
}
