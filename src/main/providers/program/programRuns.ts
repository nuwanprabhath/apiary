/** Runs of an agent's program that each give one answer. */
import { homedir } from 'node:os'
import type { EnvRules } from '../../exec/envRules'
import { spawnLoginShell, type NoStdinLoginShell } from '../../exec/spawnLoginShell'
import { fireAndForget } from '../../log/fireAndForget'
import { ChatStopError } from './chatStop'
import { ShortLivedRuns } from './shortLivedRuns'

/** For a look at an agent's version. */
export const VERSION_TIMEOUT_MS = 8_000

/** One run of `program`, whose answer is its output. The caller ends it. */
export function startRun(program: string, args: readonly string[], cwd: string, envRules: EnvRules): NoStdinLoginShell {
  return spawnLoginShell({ command: { bin: program, flags: args }, cwd, envRules, detached: true, stdin: 'ignore', settleOn: 'close' })
}

export interface RunOutput {
  /** False when there is no such program to run. */
  found: boolean
  code: number | null
  out: string
  err: string
  /** Why it could not be started at all. */
  error?: Error | undefined
}

/** What a run printed and how it ended, never logged here. One that takes too long is stopped, and has no code. */
export async function outputOfRun(shell: NoStdinLoginShell, timeoutMs: number): Promise<RunOutput> {
  let out = ''
  let err = ''
  shell.child.stdout.setEncoding('utf8').on('data', (chunk: string) => { out += chunk })
  shell.child.stderr.setEncoding('utf8').on('data', (chunk: string) => { err += chunk })
  const timer = setTimeout(() => { fireAndForget(shell.stop(), 'exec') }, timeoutMs)
  const { code, error, programMissing } = await shell.exited
  clearTimeout(timer)
  return { found: programMissing !== true, code, out, err, error }
}

/** Runs the program and answers with its output. */
export type ProgramRun = (program: string, args: readonly string[]) => Promise<string>

/** A run that gave no answer. `programMissing`: because there is no such program. */
class ProgramRunError extends Error {
  constructor(message: string, readonly programMissing: boolean) { super(message) }
}

/** No path set and none may be looked for, or there is no such program. */
export const isProgramMissing = (e: unknown): boolean =>
  (e instanceof ChatStopError && e.code === 'program-not-found') || (e instanceof ProgramRunError && e.programMissing)

export class ProgramRuns extends ShortLivedRuns {
  /** `name`: what the program is called when it says nothing itself. */
  constructor(private readonly name: string, private readonly env: EnvRules) { super() }

  /** Rejects with what the program wrote when it fails or takes too long. */
  run(timeoutMs: number, cwd = homedir()): ProgramRun {
    return (program, args) => this.use(() => startRun(program, args, cwd, this.env), async (shell) => {
      const { found, code, out, err, error } = await outputOfRun(shell, timeoutMs)
      if (error === undefined && code === 0) return out
      const text = `${err}\n${out}`.trim()
      throw new ProgramRunError(text !== '' ? text : error?.message ?? `${this.name} stopped (code ${String(code)})`, !found)
    })
  }
}
