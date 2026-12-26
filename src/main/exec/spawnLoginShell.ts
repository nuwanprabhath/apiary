import {
  spawn as nodeSpawn,
  type ChildProcess, type ChildProcessByStdio, type ChildProcessWithoutNullStreams, type SpawnOptions,
} from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import type { Readable } from 'node:stream'
import { ignoreErrors } from '@shared/ignoreErrors'
import { fireAndForget } from '../log/fireAndForget'
import { loginShellInvocation, type EnvRules, type LoginShellCommand } from './loginShell'
import { reapRule, type DeathCause, type ProcessIsolation, type ProcessOwner } from './processIsolation'
import { isNoSuchProgram } from './shellExit'

/** `child_process.spawn`'s shape, injectable so tests can hand back a fake child. */
export type LoginShellSpawn = (file: string, args: string[], options: SpawnOptions) => ChildProcess

export interface LoginShellSpec {
  command: LoginShellCommand
  /** What a ready-made command or a wrapper (`/bin/sh -c …`) runs, so that its exit can say `programMissing`; left out, it is the command's own `bin`. */
  program?: string
  cwd: string
  /** Process-group leader, so `signal`/`stop` end everything it started (a wrapper script's
   *  children too), not just the shell. Off for a child that is a single `exec`'d process. */
  detached?: boolean
  /** The shell to run; default is `loginShell()` (`$SHELL`). */
  shell?: string
  /** Which event ends `exited`: `exit` (the process is gone) or `close` (and its stdio has drained,
   *  which a caller reading all of stdout needs). Default `exit`. */
  settleOn?: 'exit' | 'close'
  /** Environment merged over the inherited one, e.g. an account's `CLAUDE_CONFIG_DIR`. */
  extraEnv?: Record<string, string>
  /** What the agent's program may not see, whatever the person's shell profile exports; null for a program that is no agent's. */
  envRules: EnvRules | null
  /** Runs it apart from Apiary (its own systemd scope on Linux), so a memory kill takes it alone; its exit then says why it was killed. */
  isolate?: { isolation: ProcessIsolation; owner: ProcessOwner }
}

interface LoginShellExit {
  code: number | null
  signal: NodeJS.Signals | null
  /** Set when the process could not be started (or signalled); `code` and `signal` are then null. */
  error?: Error
  /** True when the login shell finds no such program (or its path has none that may be run); left out when it does, or when that could not be told. */
  programMissing?: true
  /** Set, for an isolated process, when it died of a kill Apiary did not send (`memory`: the system's OOM killer). */
  cause?: DeathCause | null
}

export interface LoginShellProcess<C extends ChildProcess> {
  child: C
  /**
   * Settles exactly once, and always: on the process ending, or on the child's `'error'` event
   * (a login shell that does not exist, a cwd that is gone). It never rejects and cannot be left
   * pending by a failed spawn, so a caller that awaits it on quit cannot hang. Await it
   * rather than listening to the child's own events.
   */
  exited: Promise<LoginShellExit>
  /** Sends `sig` to the process group when it leads one (`detached`), else to the child alone. */
  signal(sig?: NodeJS.Signals): void
  /** SIGTERM, then SIGKILL after `graceMs` if it has not gone; resolves once `exited` has. */
  stop(graceMs?: number): Promise<void>
}

/** What `spawnLoginShell` returns for `stdin: 'pipe'` (the default) and `stdin: 'ignore'`, named so
 *  a holder of one need not import `node:child_process` types itself. */
export type PipedLoginShell = LoginShellProcess<ChildProcessWithoutNullStreams>
export type NoStdinLoginShell = LoginShellProcess<ChildProcessByStdio<null, Readable, Readable>>

const DEFAULT_GRACE_MS = 3000
/** A shell profile that hangs must not hold back why the program ended. */
const LOOK_TIMEOUT_MS = 10_000
/** The answer for "none"; any other exit is a program found, or a shell that failed. */
const NONE_FOUND = 44

/** Where a program is looked for: as the start that failed was made. */
type LookFrom = Pick<LoginShellSpec, 'cwd' | 'shell' | 'extraEnv'>

/** Whether a path has no file that may be run. */
function hasNoProgram(path: string): boolean {
  const isFile = ignoreErrors(() => statSync(path, { throwIfNoEntry: false })?.isFile() === true, 'a folder that cannot be read says nothing')
  if (isFile !== true) return isFile === false
  return ignoreErrors(() => { accessSync(path, constants.X_OK); return true }, 'a file that may not be run') !== true
}

/**
 * Whether the person's login shell finds no such program, or a path has none; asked after a start that ended as
 * `isNoSuchProgram` says. Never rejects: what cannot be told, `cancel` included, is not missing.
 */
export function lookForProgram(program: string, { cwd, shell, extraEnv }: LookFrom, spawn: LoginShellSpawn = nodeSpawn): { missing: Promise<boolean>; cancel: () => void } {
  if (program.includes('/')) {
    return { missing: Promise.resolve(hasNoProgram(resolvePath(cwd, program))), cancel: () => {} }
  }
  // Asked of `/bin/sh` with the `PATH` the login shell hands on: every shell has words of its own for it, and an alias or a function is not what `exec` runs.
  const look = spawnLoginShell({
    command: { bin: '/bin/sh', flags: ['-c', `command -v "$1" || exit ${String(NONE_FOUND)}`, 'sh', program] },
    cwd, shell, extraEnv, envRules: null, stdin: 'ignore', detached: true,
  }, spawn)
  look.child.stdout.resume()
  look.child.stderr.resume()
  const cancel = (): void => { look.signal('SIGKILL') }
  const timer = setTimeout(cancel, LOOK_TIMEOUT_MS)
  return { missing: look.exited.then(({ code }) => { clearTimeout(timer); return code === NONE_FOUND }), cancel }
}

/**
 * Starts a long-lived process through the user's login shell — the one way main does it, next to
 * `createExec` (`run.ts`) for a short-lived command. Owns what each hand-rolled spawn here had
 * missed at least once: the shell and argv (`loginShellInvocation`), the env (`childEnv`), the
 * process-group kill, and a mandatory `'error'` listener.
 *
 * `stdin: 'ignore'` for a process that must not wait on input (`claude -p`); `'pipe'` (the default)
 * for one spoken to over stdin (chat).
 */
export function spawnLoginShell(
  spec: LoginShellSpec & { stdin?: 'pipe' }, spawn?: LoginShellSpawn,
): PipedLoginShell
export function spawnLoginShell(
  spec: LoginShellSpec & { stdin: 'ignore' }, spawn?: LoginShellSpawn,
): NoStdinLoginShell
export function spawnLoginShell(
  spec: LoginShellSpec & { stdin?: 'pipe' | 'ignore' }, spawn: LoginShellSpawn = nodeSpawn,
): LoginShellProcess<ChildProcess> {
  const shell = loginShellInvocation(spec.command, { shell: spec.shell, extraEnv: spec.extraEnv, envRules: spec.envRules })
  const isolate = spec.isolate
  const { file, args, env, unit } = isolate === undefined ? { ...shell, unit: null } : isolate.isolation.launch(shell, isolate.owner)
  const detached = spec.detached === true
  const child = spawn(file, args, {
    cwd: spec.cwd,
    env,
    stdio: [spec.stdin ?? 'pipe', 'pipe', 'pipe'],
    ...(detached ? { detached: true } : {}),
  })

  let done = false
  // Every signal Apiary sends goes through `signal`, so a SIGKILL seen at the exit without this is someone else's.
  let signalled = false
  /** Set once the process has gone and its program is being looked for. */
  let look: ReturnType<typeof lookForProgram> | null = null
  const program = spec.program ?? (typeof spec.command === 'string' ? undefined : spec.command.bin)
  isolate?.isolation.started(child.pid, isolate.owner, unit)
  const exited = new Promise<LoginShellExit>((resolve) => {
    let ending = false
    const settle = (result: LoginShellExit): void => {
      if (ending) return
      ending = true
      const finish = (cause: DeathCause | null): void => {
        const exit = isolate === undefined ? result : { ...result, cause }
        const end = (missing: boolean): void => { done = true; resolve(missing ? { ...exit, programMissing: true } : exit) }
        if (program === undefined || signalled || !isNoSuchProgram(result.code)) { end(false); return }
        look = lookForProgram(program, spec, spawn)
        void look.missing.then(end)
      }
      if (isolate === undefined || result.error !== undefined) { finish(null); return }
      // `ended` never rejects; the second handler only keeps a broken one from leaving `exited` pending.
      isolate.isolation.ended(child.pid, unit, result.signal, signalled).then(finish, () => { finish(null) })
    }
    // `on`, not `once`: a second error (a failed kill after the spawn error) must not throw either.
    child.on('error', (error: Error) => { settle({ code: null, signal: null, error }) })
    child.once(spec.settleOn ?? 'exit', (code: number | null, signal: NodeJS.Signals | null) => { settle({ code, signal }) })
  })

  const signal = (sig: NodeJS.Signals = 'SIGTERM'): void => {
    signalled = true
    if (look !== null) { look.cancel(); return }
    try {
      if (detached && child.pid !== undefined) { process.kill(-child.pid, sig); return }
    // eslint-disable-next-line apiary/no-silent-catch -- ESRCH/EPERM: the group is gone or was never ours; the child-only kill below is the fallback
    } catch { /* fall back to the child alone */ }
    child.kill(sig)
  }

  const stop = async (graceMs = DEFAULT_GRACE_MS): Promise<void> => {
    if (done) return
    if (look !== null) { look.cancel(); await exited; return }
    const reap = isolate === undefined || child.pid === undefined ? null : await isolate.isolation.beforeKill(child.pid, unit, reapRule(isolate.owner, true))
    if (done) { await reap?.(); return }
    signal('SIGTERM')
    const timer = setTimeout(() => { signal('SIGKILL'); fireAndForget(reap?.() ?? Promise.resolve(), 'exec') }, graceMs)
    try { await exited } finally { clearTimeout(timer) }
    await reap?.()
  }

  return { child, exited, signal, stop }
}
