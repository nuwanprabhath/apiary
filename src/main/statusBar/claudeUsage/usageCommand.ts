import { mkdirSync } from 'node:fs'
import type { AccountInfo } from '@shared/domain/accounts'
import type { AccountId } from '@shared/domain/ids'
import { isRecord } from '@shared/guards'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { CLAUDE_ENV } from '../../exec/envRules'
import { createExec, type CreateExecOptions, type ExecFn } from '../../exec/run'
import { loginShellInvocation } from '../../exec/loginShell'
import { isNoSuchProgram } from '../../exec/shellExit'
import { shellQuote } from '../../exec/shellQuote'
import { lookForProgram } from '../../exec/spawnLoginShell'
import { parseUsageOutput, type UsageReport } from './limits'

/** `held`: privacy mode has not been told to allow it. `missing`: there is no Claude Code to ask. */
export type UsageAnswer = UsageReport | { kind: 'held' } | { kind: 'missing' }

/** Where the meter's limits come from; the stand-in for screenshots is the other one. */
export interface UsageSource {
  allowed(): boolean
  /** Claude Code is known to be on this machine. Until then nothing is asked, and there is no meter to hold. */
  found(): boolean
  /** A look for it has ended. */
  looked(): boolean
  /** The version the last look found; null when it could not tell. */
  version(): string | null
  /** Any of these may have changed. */
  onAllowedChanged(fn: () => void): () => void
  read(account: AccountInfo): Promise<UsageAnswer>
}

/** The `claude` the meter may ask. */
export interface UsageProgram {
  /** The path set in Settings; null to find `claude` on the login shell's `PATH`. */
  bin: () => string | null
  /** Whether it may be looked for on `PATH`; off in a test profile, which must not find the real one. */
  searchPath: boolean
  /** The one folder every run starts in, so no project's settings or instructions are read. */
  folder: string
}

export interface UsageCommandDeps extends UsageProgram {
  launchEnv: (id: AccountId) => Record<string, string>
  allowed: () => boolean
  found: () => boolean
  looked: () => boolean
  version: () => string | null
  onAllowedChanged: (fn: () => void) => () => void
  now?: () => number
  makeExec?: (options: CreateExecOptions) => ExecFn
}

/** The oldest Claude Code seen to report usage. */
const REPORTS_USAGE_FROM = '2.1.358'

export const isTooOld = (version: string | null): boolean =>
  version !== null && version.localeCompare(REPORTS_USAGE_FROM, 'en', { numeric: true }) < 0

/** The first run after an update took 10 s; later ones about 4 s. */
const RUN_TIMEOUT_MS = 45_000
const MAX_OUTPUT = 4 * 1024 * 1024

/** `/usage` is answered by the program itself: no model, no tools, no hooks, no MCP server, no saved session. */
const USAGE_ARGS = [
  '-p', '/usage', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
  '--strict-mcp-config', '--tools', '', '--settings', '{"disableAllHooks":true}',
]

/**
 * The account's environment, without its `claude setup-token` token when its folder has a login of
 * its own: the login may read every limit, the token only some.
 */
function usageEnv(account: AccountInfo, env: Record<string, string>): Record<string, string> {
  if (account.email === null) return env
  const { CLAUDE_CODE_OAUTH_TOKEN: _token, ...rest } = env
  return rest
}

/** How the program ended, from what `createExec` throws. */
function whatFailed(e: unknown): { code?: unknown; killed?: unknown } {
  return isRecord(e) && isRecord(e.cause) ? e.cause : {}
}

/** What a failed run means for the person. The program's own output may hold account details, so it is not repeated. */
function usageRunError({ code, killed }: ReturnType<typeof whatFailed>): Error {
  if (killed === true) return new Error('Claude Code took too long to report usage.')
  return new Error(`Claude Code could not report usage${typeof code === 'number' ? ` (exit ${String(code)})` : ''}.`)
}

/** Asks the installed Claude Code for its limits. One run at a time, whichever account it is for. */
export function createUsageCommand(deps: UsageCommandDeps): UsageSource {
  const makeExec = deps.makeExec ?? createExec
  const now = deps.now ?? Date.now
  let last: Promise<unknown> = Promise.resolve()

  const run = async (account: AccountInfo): Promise<UsageAnswer> => {
    // Asked when its turn comes, not when it was queued: the answer may have changed meanwhile.
    if (!deps.allowed()) return { kind: 'held' }
    // Nobody has seen what an older one does with `/usage`: it might send it to a model.
    const version = deps.version()
    if (isTooOld(version)) return { kind: 'none', version }
    const bin = deps.bin()
    if (bin === null && !deps.searchPath) return { kind: 'missing' }
    const env = usageEnv(account, deps.launchEnv(account.id))
    mkdirSync(deps.folder, { recursive: true })
    const exec = makeExec({
      scope: 'claude-usage', logAs: 'claude /usage', timeoutMs: RUN_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT, env,
    })
    // An open stdin makes `claude -p` wait for input that never comes.
    const { file, args } = loginShellInvocation(`exec ${[bin ?? 'claude', ...USAGE_ARGS].map(shellQuote).join(' ')} < /dev/null`, { envRules: CLAUDE_ENV })
    try {
      return parseUsageOutput(await exec(file, args, deps.folder), now())
    } catch (e) {
      const failed = whatFailed(e)
      const none = typeof failed.code === 'number' && isNoSuchProgram(failed.code)
      if (none && await lookForProgram(bin ?? 'claude', { cwd: deps.folder, extraEnv: env }).missing) return { kind: 'missing' }
      throw usageRunError(failed)
    }
  }

  return {
    allowed: deps.allowed,
    found: deps.found,
    looked: deps.looked,
    version: deps.version,
    onAllowedChanged: deps.onAllowedChanged,
    read: (account) => {
      const mine = last.then(() => run(account))
      last = ignoreErrorsAsync(() => mine, 'the caller hears it; the next run only waits for its turn')
      return mine
    },
  }
}
