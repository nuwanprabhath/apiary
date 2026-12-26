import type { LogScope } from '@shared/domain/log'
import { execFile } from 'node:child_process'
import { toolPathEnv } from './toolPath'
import { promisify } from 'node:util'
import { log } from '../log/logger'

const run = promisify(execFile)

/** The injectable `(file, args, cwd) => stdout` seam. */
export type ExecFn = (file: string, args: string[], cwd: string) => Promise<string>

export interface CreateExecOptions {
  timeoutMs?: number
  maxBuffer?: number
  /** Tags the slow/failed-spawn log line with the caller. */
  scope?: LogScope
  /** Added to (and overriding) Apiary's own environment. */
  env?: Record<string, string>
  /** Sent at the timeout; SIGTERM when omitted. */
  killSignal?: NodeJS.Signals
  /** Logged in place of the file, arguments and output, for a command whose text or output is private. */
  logAs?: string
}

/** How long a spawn may run before it is logged as slow, even when it eventually succeeds. */
const SLOW_SPAWN_MS = 2000

/** What a command wrote, for the caller that needs more than stdout (`codesign -dv` reports on stderr). */
export interface ExecOutput { stdout: string; stderr: string }

/**
 * Builds an `ExecFn` with one timeout/buffer policy and consistent logging. Errors are normalised:
 * stderr first, then stdout, then the raw message, since a conflicting operation's useful
 * diagnostic often lands on stdout while stderr carries only progress noise. A command ended at its
 * limit says so first.
 *
 * `execFile` only, never a shell string (CLAUDE.md's security rule) — this wraps `execFile`
 * itself, so nothing built on it can regress that.
 */
export function createExec(options: CreateExecOptions = {}): ExecFn {
  const run = createExecWithStderr(options)
  return async (file, args, cwd) => (await run(file, args, cwd)).stdout
}

/** `createExec` for a command whose report is on stderr even when it succeeds: resolves with both
 *  streams. A failure throws exactly as `createExec` does (the message is stderr, then stdout). */
export function createExecWithStderr(options: CreateExecOptions = {}): (file: string, args: string[], cwd: string) => Promise<ExecOutput> {
  const { timeoutMs = 8000, maxBuffer = 1024 * 1024, scope = 'exec', env, killSignal, logAs } = options
  const named = (file: string, args: string[]): Record<string, string> => (logAs === undefined ? { file, args: args.join(' ') } : { command: logAs })
  return async (file, args, cwd) => {
    const startedAt = Date.now()
    try {
      const { stdout, stderr } = await run(file, args, { cwd, timeout: timeoutMs, maxBuffer, ...(killSignal !== undefined ? { killSignal } : {}), env: { ...process.env, ...toolPathEnv(), ...env } })
      const durationMs = Date.now() - startedAt
      if (durationMs > SLOW_SPAWN_MS) {
        log.debug(scope, 'slow spawn', { ...named(file, args), durationMs })
      }
      return { stdout, stderr }
    } catch (e) {
      const durationMs = Date.now() - startedAt
      const err = e as { stdout?: string; stderr?: string; message: string; code?: string | number | null; killed?: boolean }
      // Node kills for too much output as well, and names that one in `code`.
      const timedOut = err.killed === true && err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      const text = [err.stderr, err.stdout].filter(Boolean).join('\n').trim()
      const said = text !== '' ? text : err.message
      const message = timedOut ? `timed out after ${String(timeoutMs / 1000)} s\n${said}` : said
      const reason = logAs === undefined ? { error: message } : { code: err.code ?? null, timedOut }
      log.debug(scope, 'spawn failed', { ...named(file, args), durationMs, ...reason })
      throw new Error(message, { cause: e })
    }
  }
}
