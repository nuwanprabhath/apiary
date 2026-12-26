/** The one place `agy` is started without a terminal: `agy acp` with its pipes as lines, and a run for one answer. */
import { createInterface } from 'node:readline'
import type { ProcessIsolation } from '../../exec/processIsolation'
import { spawnLoginShell, type LoginShellSpec, type NoStdinLoginShell } from '../../exec/spawnLoginShell'
import type { LineTransport } from './acpClient'

export interface AcpStart {
  /** The path set in Settings; null to find `agy` on the login shell's `PATH`. */
  binary: string | null
  /** `APIARY_NO_PATH_PROVIDERS`: a null `binary` is "not found", with no search. */
  noPathSearch: boolean
  cwd: string
  /** Names the process scope: the session, or what else the process is for. */
  owner: string
  isolation: ProcessIsolation | null
  shell?: string
}

export interface AcpProcess {
  transport: LineTransport
  stop(): Promise<void>
}

export const NOT_FOUND = 'agy was not found'
/** A shell's codes for a program it cannot run. */
const CANNOT_RUN: ReadonlySet<number | null> = new Set([126, 127])

/**
 * Unsets every Claude and Anthropic variable, then becomes the program. Run after the login shell,
 * so what the person's profile exports is removed with what Apiary inherited.
 */
const WITHOUT_CLAUDE = 'for n in $(env | sed -n -E \'s/^((CLAUDE|ANTHROPIC)[A-Za-z0-9_]*)=.*/\\1/p\'); do unset "$n"; done; exec "$@"'

const withoutClaude = (name: string, program: string, args: readonly string[]): LoginShellSpec['command'] =>
  ({ bin: '/bin/sh', flags: ['-c', WITHOUT_CLAUDE, name, program, ...args] })

/** One run of `program`, whose answer is its output. */
export function startRun(program: string, args: readonly string[], cwd: string): NoStdinLoginShell {
  return spawnLoginShell({ command: withoutClaude('apiary-agy', program, args), cwd, detached: true, stdin: 'ignore', settleOn: 'close' })
}

export function startAcp(start: AcpStart): AcpProcess {
  if (start.binary === null && start.noPathSearch) throw new Error(NOT_FOUND)
  const { isolation } = start
  const shell = spawnLoginShell({
    command: withoutClaude('apiary-acp', start.binary ?? 'agy', ['acp']),
    cwd: start.cwd,
    detached: true,
    settleOn: 'close',
    ...(start.shell !== undefined ? { shell: start.shell } : {}),
    ...(isolation !== null ? { isolate: { isolation, owner: { kind: 'chat', ref: start.owner } } } : {}),
  })
  const { child } = shell
  // A write after the process has gone is reported here rather than thrown at the caller.
  child.stdin.on('error', () => {})
  // Drained and dropped: it can hold conversation text, so it is never logged.
  child.stderr.resume()
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  return {
    transport: {
      send: (line) => { if (child.stdin.writable) child.stdin.write(`${line}\n`) },
      onLine: (listener) => { lines.on('line', listener) },
      onClose: (listener) => {
        void shell.exited.then(({ code, error }) => {
          listener(error !== undefined || CANNOT_RUN.has(code) ? NOT_FOUND : `agy stopped (code ${String(code)})`)
        })
      },
    },
    stop: () => shell.stop(),
  }
}
