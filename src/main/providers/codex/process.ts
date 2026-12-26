/** The one place `codex` is started without a terminal: its app-server with its pipes as lines, and a run for one answer. */
import { CLAUDES_VARIABLES, type EnvRules } from '../../exec/envRules'
import type { ProcessIsolation } from '../../exec/processIsolation'
import { spawnLoginShell, type NoStdinLoginShell } from '../../exec/spawnLoginShell'
import { agentProgram, overLines, type AgentProcess } from '../program/agentProgram'
import { startRun } from '../program/programRuns'

/**
 * Another agent's variables, and those Codex sets for the commands it runs, which would tell this one it is inside a
 * sandbox. The person's own `OPENAI_*`, `CODEX_HOME` and proxy settings stay: some sign in that way.
 */
export const CODEX_ENV: EnvRules = { strip: [CLAUDES_VARIABLES, /^CODEX_(THREAD_ID|SANDBOX|SANDBOX_NETWORK_DISABLED)$/], keep: [] }

export interface CodexStart {
  /** The path set in Settings; null to find `codex` on the login shell's `PATH`. */
  binary: string | null
  /** `APIARY_NO_PATH_PROVIDERS`: a null `binary` is "not found", with no search. */
  noPathSearch: boolean
  cwd: string
}

export interface AppServerStart extends CodexStart {
  /** Names the process scope: the session, or what else the process is for. */
  owner: string
  isolation: ProcessIsolation | null
}

const programOf = ({ binary, noPathSearch }: CodexStart): string => agentProgram('codex', binary, !noPathSearch)

/** A server of Apiary's own on its pipes, never the shared one: `app-server` with nothing after it. */
export function startAppServer(start: AppServerStart): AgentProcess {
  const { isolation } = start
  const shell = spawnLoginShell({
    command: { bin: programOf(start), flags: ['app-server'] },
    cwd: start.cwd,
    detached: true,
    settleOn: 'close',
    envRules: CODEX_ENV,
    ...(isolation !== null ? { isolate: { isolation, owner: { kind: 'chat', ref: start.owner } } } : {}),
  })
  return overLines('codex', shell)
}

/** One run of the program for its answer; the caller ends it. */
export const startCodexRun = (start: CodexStart, args: readonly string[]): NoStdinLoginShell => startRun(programOf(start), args, start.cwd, CODEX_ENV)
