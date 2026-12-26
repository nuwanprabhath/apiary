/** Finds `claude` and its version. Runs `claude --version` only: no session, nothing spent. */
import { homedir } from 'node:os'
import type { ProviderInfo } from '@shared/domain/provider'
import { errorMessage } from '@shared/errors'
import { CLAUDE_ENV } from '../../exec/envRules'
import { spawnLoginShell, type NoStdinLoginShell } from '../../exec/spawnLoginShell'
import { log } from '../../log/logger'

export interface ClaudeProbeDeps {
  /** The path set in Settings; undefined to find `claude` on the login shell's `PATH`. */
  claudeBin: () => string | undefined
  /** Whether it may be looked for on `PATH`; no test may reach the real one. */
  searchPath: boolean
  /** The main login's environment: asking a version needs no other account. */
  env: () => Record<string, string>
  shell?: string
  timeoutMs?: number
}

type Found = Pick<ProviderInfo, 'readiness' | 'version'>

/** A first run after an update can take ten seconds. */
const CLAUDE_VERSION_TIMEOUT_MS = 20_000
const KEPT_OUTPUT = 4096
const NO_CLAUDE: Found = { readiness: 'not-found', version: null }
/** Nothing could be learnt. Never holds a start back: a real one says what is wrong. */
const UNMEASURED: Found = { readiness: 'ready', version: null }

/** Only the last line is the program's: the person's shell profile may print before it. */
function claudeVersionIn(output: string): string | null {
  return /^\d+\.\d+\.\d+\S*/.exec(output.trim().split('\n').at(-1) ?? '')?.[0] ?? null
}

export function createClaudeProbe(deps: ClaudeProbeDeps): { probe: () => Promise<Found>; close: () => Promise<void> } {
  const running = new Set<NoStdinLoginShell>()
  let closed = false

  const ask = (bin: string): Promise<Found> => new Promise((resolve) => {
    const proc = spawnLoginShell({
      command: { bin, flags: ['--version'] }, cwd: homedir(), stdin: 'ignore', detached: true, settleOn: 'close',
      shell: deps.shell, extraEnv: deps.env(), envRules: CLAUDE_ENV,
    })
    running.add(proc)
    let out = ''
    const done = (found: Found): void => { clearTimeout(timer); resolve(found) }
    const timer = setTimeout(() => { done(UNMEASURED); proc.signal('SIGKILL') }, deps.timeoutMs ?? CLAUDE_VERSION_TIMEOUT_MS)
    proc.child.stdout.on('data', (d: Buffer) => { out = (out + d.toString('utf8')).slice(-KEPT_OUTPUT) })
    proc.child.stderr.resume()
    void proc.exited.then(({ code, error, programMissing }) => {
      running.delete(proc)
      if (error !== undefined) done(UNMEASURED)
      else if (programMissing === true) done(NO_CLAUDE)
      else done(code === 0 ? { readiness: 'ready', version: claudeVersionIn(out) } : UNMEASURED)
    })
  })

  return {
    probe: async () => {
      const set = deps.claudeBin()
      if (set === undefined && !deps.searchPath) return NO_CLAUDE
      if (closed) return UNMEASURED
      try {
        return await ask(set ?? 'claude')
      } catch (e) {
        log.warn('app', 'could not look for claude', { error: errorMessage(e) })
        return UNMEASURED
      }
    },
    close: async () => {
      closed = true
      await Promise.all([...running].map((proc) => proc.stop(500)))
    },
  }
}
