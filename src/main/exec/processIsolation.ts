import { spawn as nodeSpawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { errorMessage } from '@shared/errors'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { LoginShellInvocation } from './loginShell'
import { ProcessTree, recordedClaudePids, type TreeSnapshot } from './processTree'
import { createExec, type ExecFn } from './run'

/** What a long-lived process Apiary starts belongs to: a terminal (its pty id), a chat (its session id), a resident (its id). */
export type ProcessKind = 'terminal' | 'chat' | 'resident'
export interface ProcessOwner { kind: ProcessKind; ref: string }

/**
 * Why a process died of a SIGKILL Apiary did not send: `memory` when its systemd scope says
 * `oom-kill` (systemd-oomd or the kernel), `outside` for any other kill (on macOS a memory kill
 * looks the same, so it is reported as `outside`).
 */
export type DeathCause = 'memory' | 'outside'
export interface ProcessKill { owner: ProcessOwner; cause: DeathCause; at: number }
export interface LiveProcess { pid: number; owner: ProcessOwner; unit: string | null }

/** A login-shell invocation, wrapped in its own scope when isolation is on; `unit` names the scope (without `.scope`). */
export interface IsolatedLaunch extends LoginShellInvocation { unit: string | null }

/**
 * What a kill ends besides the child. `agent`: the child runs a provider's program, so all it started is an
 * agent's (its whole scope on Linux). `shell`: a person's shell, whose detached jobs are theirs and
 * outlive it as in any terminal; only the subtrees of the claude processes in it are ended.
 */
export type ReapRule = 'agent' | 'shell'

/** Chats and residents run an agent alone; a terminal is an agent's only when its command starts one. */
export function reapRule(owner: ProcessOwner, runsAgent: boolean): ReapRule {
  return owner.kind !== 'terminal' || runsAgent ? 'agent' : 'shell'
}

export interface ProcessIsolation {
  /** The command to start for `owner`: in a scope of its own when isolation is on, else `inv` as it is. */
  launch(inv: LoginShellInvocation, owner: ProcessOwner): IsolatedLaunch
  /** The process started: it is watched for memory and made the kernel OOM killer's first choice over Apiary. */
  started(pid: number | undefined, owner: ProcessOwner, unit: string | null): void
  /**
   * The process ended. Resolves with why, when it died of a SIGKILL Apiary did not send (`own` false),
   * and tells every `onKilled` listener; null for any other end. Never rejects.
   */
  ended(pid: number | undefined, unit: string | null, signal: NodeJS.Signals | number | null | undefined, own: boolean): Promise<DeathCause | null>
  onKilled(listener: (kill: ProcessKill) => void): () => void
  /** The processes started and not yet ended. */
  live(): LiveProcess[]
  /**
   * Call before signalling `pid`: records what it started (its scope is enough on Linux). The
   * returned `reap` ends whatever of that still runs once `pid` has gone or been SIGKILLed, giving
   * it `graceMs` between SIGTERM and SIGKILL (the default when omitted); it never rejects, and its
   * work runs once however often it is called; a later call can only shorten the grace, counted
   * from that call.
   */
  beforeKill(pid: number, unit: string | null, rule: ReapRule): Promise<(graceMs?: number) => Promise<void>>
}

export interface ProcessIsolationDeps {
  platform: NodeJS.Platform
  /** Runs `systemctl --user …` (short, no shell). */
  exec: ExecFn
  /** Writes `/proc/<pid>/oom_score_adj`; null where there is no such file. */
  setOomScore: ((pid: number, score: number) => Promise<unknown>) | null
  now?: () => number
  /** Starts the probe's `systemd-run … sh -c 'echo $$'` and resolves with the pid it spawned and what it printed. */
  probeSpawn?: (file: string, args: string[]) => Promise<{ pid: number | undefined; stdout: string; code: number | null }>
  /** Waits between reads of a scope's state while systemd notices it emptied. */
  sleep?: (ms: number) => Promise<void>
  /** Records and ends an unscoped child's tree; built on `exec` when omitted. */
  tree?: ProcessTree
  /** The pids Claude Code has recorded as running claude; read from `~/.claude/sessions` when omitted. */
  claudePids?: () => Promise<number[]>
}

/**
 * The kernel OOM killer prefers a higher score. Chromium gives its renderers 300; an agent's
 * process tree (with whatever it runs: a test suite, a build) goes before them and before Apiary.
 */
export const CHILD_OOM_SCORE = 500
/** systemd-run's own prefix for what it starts, so Apiary's scopes are found and cleaned by one glob. */
const SCOPE_PREFIX = 'apiary-'
const SCOPE_WAIT_TRIES = 8
const SCOPE_WAIT_MS = 250

/**
 * The flags in front of every isolated command. `--expand-environment=no` (systemd 254): in scope
 * mode systemd-run itself expands `$VAR` in the arguments, which would rewrite the shell's
 * `exec "$0" "$@"` and any `$` in a prompt. No `--collect`: a scope that ends `oom-kill` stays
 * failed until `ended` has read its result and reset it.
 */
function scopeArgs(unit: string): string[] {
  return ['--user', '--scope', '--quiet', '--expand-environment=no', '--slice=app.slice', `--unit=${unit}`, '--property=TimeoutStopSec=5s', '--']
}

/** A unit name for `owner`: the prefix, its kind, a slug of its ref and a random tail (one owner can start many). */
export function scopeUnit(owner: ProcessOwner, random: string): string {
  const ref = owner.ref.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 24).replace(/^-+|-+$/g, '')
  return `${SCOPE_PREFIX}${owner.kind}-${ref === '' ? 'x' : ref}-${random}`
}

const isSigkill = (signal: NodeJS.Signals | number | null | undefined): boolean => signal === 'SIGKILL' || signal === 9

/** `systemctl show -p ActiveState -p Result` output (`Key=value` lines) as an object. */
export function parseShow(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return out
}

/**
 * Keeps one runaway agent from taking all of Apiary with it.
 *
 * On Linux, systemd-oomd kills a whole leaf cgroup when memory pressure stays high, choosing the
 * one reclaiming most. Electron puts Apiary's main process in `app-apiary-<pid>.scope`, and every
 * child it forks lands there too, so one agent running a test suite took Apiary, Regent and every
 * session down together (35 GB peak, 2026-12-09). Each isolated launch goes through
 * `systemd-run --user --scope`, which moves itself into a new scope and then execs the command
 * (so the pid is the command's, which `~/.claude/sessions/<pid>.json` tracking needs): oomd then
 * picks the agent that is reclaiming, and Apiary stays. GNOME Terminal does the same per tab
 * (`vte-spawn-*.scope`).
 *
 * `probe` decides once whether this works here: Linux, a user manager reachable, systemd 254 or
 * newer, and the printed pid equal to the spawned one. Until it has answered, and wherever it
 * fails, launches run as before; kills are still classified (as `outside`).
 */
export class ProcessIsolationService implements ProcessIsolation {
  private scoped = false
  private readonly processes = new Map<number, LiveProcess>()
  private readonly listeners = new Set<(kill: ProcessKill) => void>()
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly tree: ProcessTree

  constructor(private readonly deps: ProcessIsolationDeps) {
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.tree = deps.tree ?? new ProcessTree({ exec: deps.exec })
  }

  get isScoped(): boolean { return this.scoped }

  /** Turns isolation on when a scoped `sh -c 'echo $$'` prints the pid it was spawned as; also clears scopes a previous run left failed. */
  async probe(): Promise<boolean> {
    if (this.deps.platform !== 'linux') return false
    try {
      const unit = `${SCOPE_PREFIX}probe-${randomBytes(4).toString('hex')}`
      const args = [...scopeArgs(unit).slice(0, -1), '--collect', '--', 'sh', '-c', 'echo $$']
      const { pid, stdout, code } = await (this.deps.probeSpawn ?? spawnForProbe)('systemd-run', args)
      this.scoped = code === 0 && pid !== undefined && stdout.trim() === String(pid)
      if (!this.scoped) log.info('exec', 'process isolation off', { code, samePid: stdout.trim() === String(pid) })
    } catch (e) {
      this.scoped = false
      log.info('exec', 'process isolation off', { error: errorMessage(e).slice(0, 120) })
    }
    if (this.scoped) {
      log.info('exec', 'process isolation on', {})
      await ignoreErrorsAsync(() => this.deps.exec('systemctl', ['--user', 'reset-failed', `${SCOPE_PREFIX}*`], '/'), 'no failed apiary scopes to reset')
      await this.logLeftoverScopes()
    }
    return this.scoped
  }

  launch(inv: LoginShellInvocation, owner: ProcessOwner): IsolatedLaunch {
    if (!this.scoped) return { ...inv, unit: null }
    const unit = scopeUnit(owner, randomBytes(3).toString('hex'))
    return { file: 'systemd-run', args: [...scopeArgs(unit), inv.file, ...inv.args], env: inv.env, unit }
  }

  started(pid: number | undefined, owner: ProcessOwner, unit: string | null): void {
    if (pid === undefined) return
    this.processes.set(pid, { pid, owner, unit })
    const set = this.deps.setOomScore
    if (set !== null) fireAndForget(set(pid, CHILD_OOM_SCORE), 'exec')
  }

  async ended(pid: number | undefined, unit: string | null, signal: NodeJS.Signals | number | null | undefined, own: boolean): Promise<DeathCause | null> {
    const known = pid === undefined ? undefined : this.processes.get(pid)
    if (pid !== undefined) this.processes.delete(pid)
    let cause: DeathCause | null = null
    try {
      const result = unit === null ? null : await this.scopeResult(unit)
      if (!own && isSigkill(signal)) cause = result === 'oom-kill' ? 'memory' : 'outside'
      else if (!own && result === 'oom-kill') cause = 'memory'
    } catch {
      cause = !own && isSigkill(signal) ? 'outside' : null
    }
    if (cause !== null && known !== undefined) {
      log.warn('exec', 'process killed from outside', { kind: known.owner.kind, ref: known.owner.ref, cause })
      const kill: ProcessKill = { owner: known.owner, cause, at: this.now() }
      for (const l of [...this.listeners]) {
        try { l(kill) } catch { log.warn('exec', 'a kill listener failed', { kind: known.owner.kind }) }
      }
    }
    return cause
  }

  onKilled(listener: (kill: ProcessKill) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  live(): LiveProcess[] { return [...this.processes.values()] }

  async beforeKill(pid: number, unit: string | null, rule: ReapRule): Promise<(graceMs?: number) => Promise<void>> {
    const scoped = rule === 'agent' && this.scoped && unit !== null
    const snap: TreeSnapshot | null = scoped ? null : await this.snapshotFor(pid, rule)
    const hurry = { now: false }
    const work = async (graceMs?: number): Promise<void> => {
      if (snap !== null) { await this.tree.reap(snap, graceMs, hurry); return }
      if (!scoped) return
      // The scope's cgroup holds everything the child started, in whatever session or group.
      try {
        await this.deps.exec('systemctl', ['--user', 'kill', '--signal=SIGKILL', `${unit}.scope`], '/')
      } catch (e) {
        log.debug('exec', 'scope already gone at reap', { error: errorMessage(e).slice(0, 120) })
      }
    }
    let reaping: Promise<void> | null = null
    return (graceMs) => {
      if (reaping === null) reaping = work(graceMs).catch((e: unknown) => { log.warn('exec', 'reap failed', { error: errorMessage(e).slice(0, 120) }) })
      else if (graceMs !== undefined) setTimeout(() => { hurry.now = true }, graceMs).unref()
      return reaping
    }
  }

  private async snapshotFor(pid: number, rule: ReapRule): Promise<TreeSnapshot | null> {
    if (rule === 'agent') return this.tree.snapshot(pid)
    const agents = await (this.deps.claudePids ?? recordedClaudePids)()
    return agents.length === 0 ? null : this.tree.snapshot(pid, new Set(agents))
  }

  /**
   * Scopes an earlier Apiary run left running: an agent's tool command outlives its agent and keeps
   * the scope alive. Logged, never stopped, since what they hold is the user's; counts only.
   */
  private async logLeftoverScopes(): Promise<void> {
    try {
      const list = await this.deps.exec('systemctl', ['--user', 'list-units', '--type=scope', '--state=active', '--plain', '--no-legend', `${SCOPE_PREFIX}*`], '/')
      const units = list.split('\n').map((l) => l.trim().split(/\s+/)[0] ?? '')
        .filter((u) => u.startsWith(SCOPE_PREFIX) && !u.startsWith(`${SCOPE_PREFIX}probe-`))
      for (const unit of units) {
        const f = parseShow(await this.deps.exec('systemctl', ['--user', 'show', '--timestamp=unix', '-p', 'ActiveEnterTimestamp', '-p', 'TasksCurrent', '-p', 'MemoryCurrent', unit], '/'))
        const since = Number((f.ActiveEnterTimestamp ?? '').replace(/^@/, ''))
        const count = (v: string | undefined): number | null => (v !== undefined && /^\d+$/.test(v) ? Number(v) : null)
        const memory = count(f.MemoryCurrent)
        log.info('exec', 'scope left by an earlier run', {
          kind: unit.slice(SCOPE_PREFIX.length).split('-')[0] ?? '',
          ageMinutes: since > 0 ? Math.round((this.now() / 1000 - since) / 60) : null,
          processes: count(f.TasksCurrent),
          memoryMb: memory === null ? null : Math.round(memory / 1048576),
        })
      }
    } catch (e) {
      log.debug('exec', 'could not list leftover scopes', { error: errorMessage(e).slice(0, 120) })
    }
  }

  /** The scope's `Result` once systemd has seen it empty (it may still read `active` for a moment), then the failed scope is reset. */
  private async scopeResult(unit: string): Promise<string | null> {
    let fields: Record<string, string> = {}
    for (let i = 0; i < SCOPE_WAIT_TRIES; i++) {
      fields = parseShow(await this.deps.exec('systemctl', ['--user', 'show', '-p', 'ActiveState', '-p', 'Result', `${unit}.scope`], '/'))
      if (fields.ActiveState !== 'active' && fields.ActiveState !== 'deactivating') break
      await this.sleep(SCOPE_WAIT_MS)
    }
    if (fields.ActiveState === 'failed') await ignoreErrorsAsync(() => this.deps.exec('systemctl', ['--user', 'reset-failed', `${unit}.scope`], '/'), 'the scope may already be collected')
    return fields.Result ?? null
  }
}

/** A process isolation that never scopes: what a test or a caller with none gets. Kills are still classified. */
export function unscopedIsolation(): ProcessIsolationService {
  return new ProcessIsolationService({ platform: 'aix', exec: createExec({ scope: 'exec', timeoutMs: 5000 }), setOomScore: null })
}

function spawnForProbe(file: string, args: string[]): Promise<{ pid: number | undefined; stdout: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = nodeSpawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let stdout = ''
    const timer = setTimeout(() => { child.kill('SIGKILL') }, 5000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ pid: child.pid, stdout, code }) })
  })
}
