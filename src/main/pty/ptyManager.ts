import { existsSync } from 'node:fs'
import type * as pty from 'node-pty'
import { ignoreErrors } from '@shared/ignoreErrors'
import { CLAUDE_ENV, type EnvRules } from '../exec/envRules'
import { loginShellInvocation, type LoginShellCommand } from '../exec/loginShell'
import { reapRule, unscopedIsolation, type ProcessIsolation, type ProcessOwner, type ReapRule } from '../exec/processIsolation'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { AccountId, ProviderId } from '@shared/domain/ids'
import { within } from '@shared/within'
import { ScreenBuffers, type ScreenSnapshot } from './screen'
import { strippedMarkers } from '../exec/childEnv'
import { REPLY_WINDOW_MS, asksTerminal, isTerminalReply } from './terminalReplies'
import { spawnPty } from './spawnPty'
import { linkHelperEnv, takeLinks, type LinkHelper } from './linkHelper'

export type { LinkHelper }

/** Another agent's program is named with what it may not see (`ProviderBase.env`); a `tui` one with neither is Claude's. */
type WhoseProgram = { provider: ProviderId; envRules: EnvRules } | { provider?: undefined; envRules?: undefined }

const CLAUDES_OWN = { provider: 'claude', envRules: CLAUDE_ENV } as const
const NOBODYS = { provider: null, envRules: null }

export type SpawnOptions = WhoseProgram & {
  id: string
  cwd: string
  /** Payload passed to `$SHELL -l -c`, or a program with its arguments. */
  command: LoginShellCommand
  cols?: number
  rows?: number
  /** A full-screen program that reads keys itself (Claude Code), not a plain shell: see `whenQuiet()`. Set only when the command starts an agent. */
  tui?: boolean
  /** Extra environment for this child, merged over the inherited environment. */
  env?: Record<string, string>
  /** The Claude account a `claude` pty runs under; the tracker reads that account's `sessions` folder. */
  account?: AccountId
  /** Who the process is for a memory kill report; a terminal named by its pty id when omitted. */
  owner?: ProcessOwner
}

type DataHandler = (id: string, data: string) => void
type ExitHandler = (id: string, exitCode: number, signal: number | undefined) => void

/** How a `killAndWait` ended: stopped on the default signal, only after SIGKILL, or still running. */
export type KillResult = 'exited' | 'killed' | 'alive'

/** Entries without a live child are kept for `cwd`; the oldest beyond this many are forgotten. */
const MAX_DEAD_ENTRIES = 500

const PTY_SIGKILL_WAIT_MS = 1000

/**
 * Per-process cap, in `killAll()`, on how long we wait for a killed PTY's real exit. Measured on
 * macOS with node-pty spawning `/bin/bash`: a normal login shell's `onExit` fires ~5-200ms after
 * `kill()`; a shell that traps SIGHUP/SIGTERM did not exit within 3000ms at all. 1500ms is
 * 7-10x the well-behaved case while keeping `app.quit()` responsive. Not measured against a real
 * `claude --resume` child.
 */
const PTY_KILL_TIMEOUT_MS = 1500

/**
 * On quit, what an agent left running gets this long between SIGTERM and SIGKILL, so the SIGKILL
 * is sent inside `killAll`'s bound: main exits right after, and a pending timer dies with it.
 */
const QUIT_REAP_GRACE_MS = 500

/** Switch to the alternate screen: a full-screen program emits it once the tty is in raw mode, so input written now arrives as keystrokes. */
const ALT_SCREEN = '\x1b[?1049h'

/**
 * Whether a pty's reads can be paused for flow control. Not on Linux: neither the read handle's
 * `readStop`/`readStart` nor node-pty's own `pause`/`resume` read again after a resume there
 * (measured on the GitHub Ubuntu runner, node-pty 1.x), which would freeze a flooding terminal for
 * good. Linux keeps the coalescer's 256 KB flush cap instead.
 */
const PAUSES_READS = process.platform !== 'linux'

interface ReadHandle { readStop(): unknown; readStart(): unknown }

function isReadHandle(v: unknown): v is ReadHandle {
  return typeof v === 'object' && v !== null && 'readStop' in v && typeof v.readStop === 'function'
    && 'readStart' in v && typeof v.readStart === 'function'
}

/**
 * The libuv handle under a Unix pty's read stream. node-pty's own `pause()`/`resume()` pause the
 * stream, and on macOS a stream resumed while the kernel already holds output never reads again
 * (measured with node-pty 1.x: a flood stalls for good). Stopping and starting the handle itself
 * does not. Null where the shape is not there (Windows' conpty), which falls back to node-pty's.
 */
function readHandleOf(child: pty.IPty): ReadHandle | null {
  const socket: unknown = Reflect.get(child, '_socket')
  if (typeof socket !== 'object' || socket === null) return null
  const handle: unknown = Reflect.get(socket, '_handle')
  return isReadHandle(handle) ? handle : null
}

/**
 * Everything the manager knows about one pty id, replaced or dropped as a unit.
 *
 * `child` is the occupant's identity: every callback compares its own IPty with `entry.child`
 * before acting. It is null once the process exited on its own; the entry then stays only for
 * `cwd` (`resolveShellCwd` reads it afterwards), until a respawn replaces it. `kill()` keeps it too.
 */
interface PtyEntry {
  child: pty.IPty | null
  cwd: string
  size: { cols: number; rows: number }
  expectTui: boolean
  tuiStarted: boolean
  startedAt: number
  lastDataAt: number
  outputCount: number
  /** The account the process was started under; null for a plain shell. */
  accountId: AccountId | null
  /** Whose program it is; null for a plain shell. */
  provider: ProviderId | null
  /** The program in front when output last asked the terminal something (`terminalReplies.ts`), and when. */
  asked: { by: string; at: number } | null
  /** The start of a link sequence (`linkHelper.ts`) the last chunk ended in. */
  linkHeld: string
  /** This child's scope, and whether Apiary killed it, so its exit can tell a memory kill from our own. */
  life: { unit: string | null; own: boolean; reap: ReapRule }
}

export class PtyManager {
  /** The one place per-pty state lives: never add a second map keyed by pty id. */
  private entries = new Map<string, PtyEntry>()

  /**
   * `links`: the `$BROWSER` helper every pty gets, so a link a program opens reaches its window
   * (`onLink`); null leaves `BROWSER` as the user's environment has it.
   */
  constructor(
    private readonly maxDeadEntries = MAX_DEAD_ENTRIES,
    private readonly links: LinkHelper | null = null,
    /** Runs each pty apart from Apiary (`exec/processIsolation.ts`), so a memory kill takes one terminal, not the app. */
    private readonly isolation: ProcessIsolation = unscopedIsolation(),
  ) {}

  /** A headless terminal per pty: what is on screen differs from what was sent (see `screen.ts`). */
  private screens = new ScreenBuffers()
  private dataHandlers: DataHandler[] = []
  private linkHandlers: DataHandler[] = []
  private exitHandlers: ExitHandler[] = []
  /** Reaps recorded and not yet finished, including a closed tab's: quit finishes them within its bound. */
  private reaping = new Set<Promise<(graceMs?: number) => Promise<void>>>()

  onData(handler: DataHandler): void { this.dataHandlers.push(handler) }
  /** A link a program in the pty asked to open (`$BROWSER`, `linkHelper.ts`). */
  onLink(handler: DataHandler): void { this.linkHandlers.push(handler) }
  onExit(handler: ExitHandler): void { this.exitHandlers.push(handler) }
  has(id: string): boolean { return this.liveChild(id) !== undefined }
  private liveChild(id: string): pty.IPty | undefined { return this.entries.get(id)?.child ?? undefined }

  /** The cwd a pty was spawned with, so a second pty can be keyed off it without the renderer sending a path. */
  getCwd(id: string): string | undefined { return this.entries.get(id)?.cwd }

  /**
   * The process id behind each live TUI pty. Sessions run as `$SHELL -l -c 'exec claude …'` and
   * `exec` keeps the pid, so this is the key of `~/.claude/sessions/<pid>.json`
   * (see `claudeSessionTracker.ts`).
   */
  tuiProcesses(): Map<string, { pid: number; accountId: AccountId | null }> {
    const out = new Map<string, { pid: number; accountId: AccountId | null }>()
    for (const [id, entry] of this.entries) {
      if (entry.child !== null && entry.expectTui) out.set(id, { pid: entry.child.pid, accountId: entry.accountId })
    }
    return out
  }

  accountOf(id: string): AccountId | null {
    const entry = this.entries.get(id)
    return entry !== undefined && entry.child !== null ? entry.accountId : null
  }

  /** The process of every plain shell that runs: what is below one was started by the person. */
  shellPids(): Set<number> {
    return new Set([...this.entries.values()].flatMap(({ child, expectTui }) => (child === null || expectTui ? [] : [child.pid])))
  }

  /** The provider whose program a live pty runs; null for a plain shell. */
  providerOf(id: string): ProviderId | null {
    const entry = this.entries.get(id)
    return entry !== undefined && entry.child !== null ? entry.provider : null
  }

  /** When the live process in this pty started (epoch ms); 0 when there is none. */
  startedAt(id: string): number {
    const entry = this.entries.get(id)
    return entry?.child ? entry.startedAt : 0
  }

  /** The size a live pty has now, so a respawn on the same id opens at the width the view is at. */
  sizeOf(id: string): { cols: number; rows: number } | undefined {
    return this.entries.get(id)?.size
  }

  spawn(opts: SpawnOptions): void {
    if (!existsSync(opts.cwd)) {
      throw new Error(`Working directory does not exist: ${opts.cwd}`)
    }
    this.kill(opts.id)

    const extraEnv = this.links === null ? opts.env : { ...linkHelperEnv(this.links), ...opts.env }
    const owner = opts.owner ?? { kind: 'terminal', ref: opts.id }
    const { provider, envRules } = opts.provider !== undefined ? opts : opts.tui === true ? CLAUDES_OWN : NOBODYS
    const shell = this.isolation.launch(loginShellInvocation(opts.command, { extraEnv, envRules }), owner)
    const child = spawnPty(shell.file, shell.args, {
      name: 'xterm-256color',
      cwd: opts.cwd,
      cols: opts.cols ?? 80,
      rows: opts.rows ?? 24,
      env: shell.env,
    })

    const entry: PtyEntry = {
      child,
      cwd: opts.cwd,
      size: { cols: opts.cols ?? 80, rows: opts.rows ?? 24 },
      expectTui: opts.tui ?? false,
      tuiStarted: false,
      startedAt: Date.now(),
      lastDataAt: Date.now(),
      outputCount: 0,
      accountId: opts.account ?? null,
      provider,
      asked: null,
      linkHeld: '',
      life: { unit: shell.unit, own: false, reap: reapRule(owner, provider !== null) },
    }
    const life = entry.life
    this.isolation.started(child.pid, owner, shell.unit)
    // Registered before the first byte is rendered, so the first screen is at the right width.
    this.entries.set(opts.id, entry)
    this.screens.resize(opts.id, entry.size.cols, entry.size.rows)

    child.onData((raw) => {
      if (this.entries.get(opts.id)?.child !== child) return
      const data = this.withoutLinks(opts.id, entry, raw)
      if (data === '') return
      this.screens.write(opts.id, data)
      entry.lastDataAt = Date.now()
      entry.outputCount += 1
      if (data.includes(ALT_SCREEN)) entry.tuiStarted = true
      if (asksTerminal(data)) entry.asked = { by: child.process, at: Date.now() }
      for (const h of this.dataHandlers) h(opts.id, data)
    })
    child.onExit(({ exitCode, signal }) => {
      log.info('pty', 'exited', { id: opts.id, exitCode, signal })
      fireAndForget(this.isolation.ended(child.pid, life.unit, signal, life.own), 'pty')
      const current = this.entries.get(opts.id)
      // A killed child's exit can arrive after a respawn took the entry.
      if (current !== undefined && current.child !== null && current.child !== child) return
      if (current !== undefined) {
        // Exited on its own: release the headless `Terminal` (up to 1,000 lines of scrollback). `cwd` is kept.
        current.child = null
        this.screens.dispose(opts.id)
        this.trimDead()
      }
      for (const h of this.exitHandlers) h(opts.id, exitCode, signal)
    })

    // The command is not logged: it can carry a session id and whatever the user configured.
    log.info('pty', 'spawned', {
      id: opts.id,
      cwd: opts.cwd,
      tui: opts.tui ?? false,
      env: Object.keys(opts.env ?? {}),
      // Non-empty only when Apiary was started from inside a Claude Code session (see childEnv.ts).
      stripped: strippedMarkers(process.env),
      cols: opts.cols ?? 80,
      rows: opts.rows ?? 24,
    })
  }

  /** The screen, history included, for a late-attaching view (see `ScreenBuffers.snapshot`). Null if nothing was printed or the pty does not exist. */
  snapshot(id: string): Promise<ScreenSnapshot | null> {
    return this.screens.snapshot(id)
  }

  /** What is on the screen right now as plain text, rendered from the headless terminal: the input `classifyActivity` needs. */
  screen(id: string): string {
    return this.screens.read(id)
  }

  /** What is typed, not yet sent, in Claude Code's input box on the screen; null when there is none. */
  typedInput(id: string): string | null {
    return this.screens.typedInput(id)
  }

  /** Chunks of output so far; pass it to `whenQuiet` as `after` so the quiet before your write is not mistaken for the quiet after. */
  outputCount(id: string): number {
    const entry = this.entries.get(id)
    return entry?.child ? entry.outputCount : 0
  }

  /** When this pty last produced output, for `classifyActivity`; 0 for an id that never existed. */
  lastOutputAt(id: string): number {
    const entry = this.entries.get(id)
    return entry?.child ? entry.lastDataAt : 0
  }

  /**
   * Resolves once the pty looks ready to be written to.
   *
   * Until a full-screen program puts the tty into raw mode, the line discipline is in canonical
   * mode and translates carriage return to newline (ICRNL): a prompt written then lands in the
   * input box and never submits.
   *
   * A `tui` pty waits for the child to take the screen; every pty waits for its output to go
   * quiet. `capMs` bounds both: a child that never gets there is written to anyway.
   */
  whenQuiet(
    id: string,
    { quietMs, capMs, after }: { quietMs: number; capMs: number; after?: number },
  ): Promise<void> {
    return new Promise((resolve) => {
      const deadline = Date.now() + capMs
      const needsTui = this.entries.get(id)?.expectTui === true
      const tick = (): void => {
        const entry = this.entries.get(id)
        if (!entry?.child) return resolve()
        const started = !needsTui || entry.tuiStarted
        const reacted = after === undefined || entry.outputCount > after
        const quietFor = Date.now() - entry.lastDataAt
        if (started && reacted && quietFor >= quietMs) return resolve()
        if (Date.now() >= deadline) return resolve()
        setTimeout(tick, 25)
      }
      tick()
    })
  }

  /** False when there is no live child or the write threw: the pty can exit before the keystroke lands. */
  write(id: string, data: string): boolean {
    const entry = this.entries.get(id)
    const child = entry?.child
    if (!child) return false
    if (this.answersGoneAsker(entry.asked, child, data)) {
      log.debug('pty', 'dropped a late terminal reply', { id, asker: entry.asked?.by ?? null })
      return true
    }
    try {
      child.write(data)
      return true
    } catch {
      return false
    }
  }

  /** `raw` with its link sequences taken out; each link with this run's token goes to `onLink`. */
  private withoutLinks(id: string, entry: PtyEntry, raw: string): string {
    if (this.links === null) return raw
    const { out, links, held } = takeLinks(entry.linkHeld, raw, this.links.token)
    entry.linkHeld = held
    for (const url of links) for (const h of this.linkHandlers) h(id, url)
    return out
  }

  /** A reply to a terminal query that arrives once the program that asked has left the front (it
   *  gave up waiting): written on, the shell would read it as typing. */
  private answersGoneAsker(asked: PtyEntry['asked'], child: pty.IPty, data: string): boolean {
    if (asked === null || Date.now() - asked.at > REPLY_WINDOW_MS || !isTerminalReply(data)) return false
    return ignoreErrors(() => child.process, 'a pty that is exiting has no foreground program') !== asked.by
  }

  /** Forgets the oldest entries with no child once more than `MAX_DEAD_ENTRIES` remain. */
  private trimDead(): void {
    let dead = 0
    for (const e of this.entries.values()) if (e.child === null) dead += 1
    for (const [id, e] of this.entries) {
      if (dead <= this.maxDeadEntries) break
      if (e.child !== null) continue
      this.entries.delete(id)
      dead -= 1
    }
  }

  /**
   * An unchanged size raises no SIGWINCH, so a readline shell does not redraw; a `TerminalView`
   * mounting onto a running pty at its existing size would look blank.
   *
   * Measured against a real idle login shell, two approaches fail:
   * - A bare `child.kill('SIGWINCH')`: readline redisplays only when its TIOCGWINSZ query, made
   *   in the handler, reports an actual change.
   * - Two `resize()` calls in the same synchronous turn (one row off, then back): POSIX signals of
   *   one type coalesce before the child runs its handler, so the shell sees no change.
   *
   * What works: kick to one row off the target, then resize back to the target one microtask
   * later. That gap lets the kernel deliver the first SIGWINCH, so the shell redraws. A microtask
   * is not an event-loop turn, so no other IPC message can land between the two calls. Only a
   * genuine no-op pays for it.
   */
  resize(id: string, cols: number, rows: number): void {
    const entry = this.entries.get(id)
    const child = entry?.child
    if (entry === undefined || !child) return
    // A bad renderer message must not size the headless xterm in this process without bound.
    const clampedCols = Number.isFinite(cols) ? Math.min(1000, Math.max(1, Math.trunc(cols))) : 80
    const clampedRows = Number.isFinite(rows) ? Math.min(500, Math.max(1, Math.trunc(rows))) : 24
    const last = entry.size
    const isNoOp = last.cols === clampedCols && last.rows === clampedRows
    ignoreErrors(() => {
      if (isNoOp) {
        const kickedRows = clampedRows > 1 ? clampedRows - 1 : clampedRows + 1
        child.resize(clampedCols, kickedRows)
        queueMicrotask(() => {
          ignoreErrors(() => child.resize(clampedCols, clampedRows), 'the process can exit between the two halves of the kick')
        })
      } else {
        child.resize(clampedCols, clampedRows)
        entry.size = { cols: clampedCols, rows: clampedRows }
        this.screens.resize(id, clampedCols, clampedRows)
      }
    }, 'the pty can exit before the resize lands')
  }

  /**
   * Continues a program that suspended itself (SIGCONT to the pty's process group).
   *
   * Claude Code handles Ctrl+Z itself: it prints "Claude Code has been suspended. Run `fg`…" and
   * waits for SIGCONT. It runs as `exec claude` with no shell, so there is no `fg`. Measured on
   * Claude Code 2.1.284: the process is not stopped (`ps` shows `S`, not `T`), and a SIGCONT to
   * its group brings it back with the draft intact.
   *
   * The group, not just the pid: the process is the session leader, so its pid is the group id
   * and anything it started (a tool call's shell) is continued too.
   */
  resume(id: string): void {
    const entry = this.entries.get(id)
    const child = entry?.child
    if (!child) return
    log.info('pty', 'resuming', { id })
    try {
      process.kill(-child.pid, 'SIGCONT')
    } catch {
      ignoreErrors(() => process.kill(child.pid, 'SIGCONT'), 'already gone')
    }
  }

  /**
   * Stops reading the child's output (flow control: its windows have fallen behind). The child
   * blocks once the kernel's pty buffer fills; nothing is lost. Not the same as `resume` above,
   * which continues a stopped process.
   */
  pauseOutput(id: string): void {
    if (!PAUSES_READS) return
    const child = this.liveChild(id)
    if (child === undefined) return
    const handle = readHandleOf(child)
    if (handle === null) child.pause()
    else handle.readStop()
  }

  resumeOutput(id: string): void {
    if (!PAUSES_READS) return
    const child = this.liveChild(id)
    if (child === undefined) return
    const handle = readHandleOf(child)
    if (handle === null) child.resume()
    else handle.readStart()
  }

  kill(id: string): void { this.end(id) }

  /**
   * Records what the child started, then signals it; once it has exited, ends what it left running.
   * Resolves with that `reap` (also for an escalation to call), or null when there was no child.
   */
  private end(id: string, reapGraceMs?: number): { reap: Promise<(graceMs?: number) => Promise<void>>; exited: Promise<void> } | null {
    const entry = this.entries.get(id)
    const child = entry?.child
    if (entry === undefined || !child) return null
    log.info('pty', 'killing', { id })
    // The entry stays for `cwd`, as after a process that exited on its own: a chat that took over a
    // `new:` session killed its pty, and that session's shells are still keyed off it.
    entry.child = null
    entry.life.own = true
    this.screens.dispose(id)
    const exited = new Promise<void>((resolve) => { child.onExit(() => resolve()) })
    const reap = this.isolation.beforeKill(child.pid, entry.life.unit, entry.life.reap).then((r) => {
      ignoreErrors(() => child.kill(), 'already gone')
      fireAndForget(exited.then(() => r(reapGraceMs)).finally(() => { this.reaping.delete(reap) }), 'pty')
      return r
    })
    this.reaping.add(reap)
    return { reap, exited }
  }

  /**
   * Kills every live PTY and waits for each real exit (bounded by `timeoutMs` per process). On
   * quit: node-pty delivers a killed process's exit from a background thread, and if that is in
   * flight when Electron's teardown begins it throws with no JS context and aborts the process.
   *
   * This reduces the race, it does not eliminate it: a child that ignores the kill is abandoned
   * after the timeout so `app.quit()` cannot hang, and its late `onExit` can still hit it.
   */
  async killAll(timeoutMs = PTY_KILL_TIMEOUT_MS): Promise<void> {
    // What an agent left running is ended within the same bound, so quit cannot hang on it; a tab
    // closed just before has its reap hurried to the quit grace.
    const earlier = within(Promise.all([...this.reaping].map((reap) => reap.then((r) => r(QUIT_REAP_GRACE_MS)))), timeoutMs)
    await Promise.all([...this.entries.keys()].map(async (id) => {
      const { result, reaped } = this.stopAndWait(id, timeoutMs, QUIT_REAP_GRACE_MS)
      await result
      await within(reaped, timeoutMs)
    }))
    await earlier
  }

  /**
   * `kill(id)`, then SIGKILL to the process group (the pid if the group is gone) after `timeoutMs`,
   * then up to 1,000 ms more. `'alive'` only when the process still has not exited.
   */
  killAndWait(id: string, timeoutMs = PTY_KILL_TIMEOUT_MS): Promise<KillResult> {
    return this.stopAndWait(id, timeoutMs).result
  }

  private stopAndWait(id: string, timeoutMs: number, reapGraceMs?: number): { result: Promise<KillResult>; reaped: Promise<void> } {
    const child = this.entries.get(id)?.child
    const ending = this.end(id, reapGraceMs)
    if (!child || ending === null) return { result: Promise.resolve('exited'), reaped: Promise.resolve() }
    const result = new Promise<KillResult>((resolve) => {
      let settled = false
      let escalated = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = (result: KillResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      }
      const escalate = (): void => {
        escalated = true
        log.warn('pty', 'did not stop, sending SIGKILL', { id })
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          ignoreErrors(() => process.kill(child.pid, 'SIGKILL'), 'already gone')
        }
        fireAndForget(ending.reap.then((r) => r(reapGraceMs)), 'pty')
        timer = setTimeout(() => done('alive'), PTY_SIGKILL_WAIT_MS)
      }
      child.onExit(() => done(escalated ? 'killed' : 'exited'))
      // `timeoutMs` counts from the hangup, which is sent once the tree has been recorded.
      fireAndForget(ending.reap.then(() => { if (!settled) timer = setTimeout(escalate, timeoutMs) }), 'pty')
    })
    const reaped = ending.reap.then(async (r) => { await ending.exited; await r(reapGraceMs) })
    return { result, reaped }
  }
}
