import { randomUUID } from 'node:crypto'
import type { LogScope } from '@shared/domain/log'
import { CLAUDE_ENV } from '../exec/envRules'
import type { LoginShellCommand } from '../exec/loginShell'
import { spawnLoginShell, type LoginShellSpawn, type LoginShellSpec, type PipedLoginShell } from '../exec/spawnLoginShell'
import { log } from '../log/logger'
import { LineBuffer } from './lineBuffer'
import { controlLine, parseLine, type Line } from './protocol'
import { rateLimitsOf, type ReportedLimits } from './rateLimits'

/** How often a burst of streamed text reaches the window: often enough to read as live. */
export const EMIT_EVERY_MS = 120
/** How much of stderr is kept, to say why a process stopped. */
const STDERR_TAIL = 2000
/** How long a stopped process gets to exit before it is killed outright. */
const STOP_GRACE_MS = 3000
/**
 * How long after claude answers an interrupt its turn's `result` may still come. A turn it stops
 * ends at once, its `result` right behind the answer; with no turn running, claude answers and
 * sends nothing more (measured on 2.1.302).
 */
const INTERRUPT_SETTLE_MS = 2000
/** The error of a request made once the process is stopping or gone. */
export const CHAT_STOPPED = 'This chat has stopped'

export interface ClaudeRun {
  command: LoginShellCommand
  /** The program `command` runs, for an owner that says when there is none. */
  program?: string
  cwd: string
  /** The environment of the account it runs under, and whatever its owner adds: required, so no claude starts under the wrong login. */
  env: Record<string, string>
  /** Runs it apart from Apiary, so a memory kill takes it alone. */
  isolate?: LoginShellSpec['isolate']
  /** Injectable for tests. */
  spawn?: LoginShellSpawn | undefined
}

/** How the process ended: its exit, whether `stop` asked for it, and the last of its stderr. */
export interface ClaudeExit extends Awaited<PipedLoginShell['exited']> {
  stopped: boolean
  stderr: string
}

export interface ClaudeProcessEvents {
  /** Whose log lines its trouble goes under. */
  scope: LogScope
  /**
   * The lines of one chunk of output, without the answers to `request`. Read the whole of it, there and
   * then: a line is parsed, and an answer or the limits between two lines handed on, as it is reached.
   */
  onLines: (lines: Iterable<Line>) => void
  /** Claude reported the account's limits (`rate_limit_event`); the line itself comes through `onLines` too. */
  onLimits: (limits: ReportedLimits) => void
  /** Called once: the process ended, or could not be started. */
  onExit: (exit: ClaudeExit) => void
}

interface Waiter { answered: () => void; resolve: (answer: Line) => void }

/**
 * One long-lived stream-json `claude`: how it is started, read, written to, asked and stopped. It holds
 * the process and decides nothing; what a line means is its owner's (`ChatSession`, `ResidentChat`).
 */
export class ClaudeProcess {
  /** Resolves after `onExit` has run, and always: a process that could not be started ends too. */
  readonly exited: Promise<void>
  private readonly shell: PipedLoginShell
  private readonly buffer: LineBuffer
  private stderr = ''
  private stopping = false
  private gone = false
  /** Our own control requests waiting for claude's `control_response`, by request id. */
  private readonly awaiting = new Map<string, Waiter>()

  constructor(run: ClaudeRun, private readonly events: ClaudeProcessEvents) {
    this.buffer = new LineBuffer((length) => { log.warn(events.scope, `dropped an output line of ${String(length)} characters`) })
    this.shell = spawnLoginShell({
      command: run.command, program: run.program, cwd: run.cwd, extraEnv: run.env, envRules: CLAUDE_ENV, ...(run.isolate !== undefined ? { isolate: run.isolate } : {}),
    }, run.spawn)
    const { child } = this.shell
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { events.onLines(this.linesOf(chunk)) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL) })
    // A write after the process has gone is reported here rather than thrown at the caller.
    child.stdin.on('error', () => {})
    this.exited = this.shell.exited.then((exit) => {
      this.gone = true
      events.onExit({ ...exit, stopped: this.stopping, stderr: this.stderr })
      for (const waiter of this.awaiting.values()) waiter.resolve({ subtype: 'error', error: 'claude exited' })
      this.awaiting.clear()
    })
  }

  get pid(): number | null { return this.shell.child.pid ?? null }
  /** `stop` was called: it takes nothing more, though it may not have gone yet. */
  get stopped(): boolean { return this.stopping }
  /** False from the moment `stop` ends stdin: a line written then would reach no claude. */
  get writable(): boolean { return !this.gone && !this.stopping }

  /** Writes a line; one that would reach no claude is dropped, so an owner that must say so asks `writable` first. */
  write(line: Line): void {
    if (this.writable) this.shell.child.stdin.write(`${JSON.stringify(line)}\n`)
  }

  /**
   * Sends a control request and resolves with claude's answer (`response`, `subtype`, `error`), or an
   * error answer when the process stops first; it never rejects. `answered` runs as claude's own answer
   * is read, before the line after it, and not for an error of ours.
   */
  request(request: Line, answered: () => void = () => {}): Promise<Line> {
    if (!this.writable) return Promise.resolve({ subtype: 'error', error: CHAT_STOPPED })
    const id = randomUUID()
    return new Promise((resolve) => {
      this.awaiting.set(id, { answered, resolve })
      this.write(controlLine(id, request))
    })
  }

  /**
   * Asks claude to stop its turn. Resolves `INTERRUPT_SETTLE_MS` after the answer: a turn still open
   * then gets no `result`, and its owner ends it. `answered` as for `request`.
   */
  async interrupt(answered?: () => void): Promise<void> {
    await this.request({ subtype: 'interrupt' }, answered)
    await new Promise((r) => setTimeout(r, INTERRUPT_SETTLE_MS))
  }

  /** Ends the process: SIGTERM, then SIGKILL if it has not gone after a grace period. */
  async stop(): Promise<void> {
    if (this.gone) return
    this.stopping = true
    this.shell.child.stdin.end()
    await this.shell.stop(STOP_GRACE_MS)
    await this.exited
  }

  private *linesOf(chunk: string): Generator<Line> {
    for (const text of this.buffer.push(chunk)) {
      const line = parseLine(text)
      if (line === null) continue
      if (line.type === 'control_response') { this.settle(line.response as Line | undefined); continue }
      const limits = rateLimitsOf(line)
      if (limits !== null) this.events.onLimits(limits)
      yield line
    }
  }

  private settle(answer: Line | undefined): void {
    const id = typeof answer?.request_id === 'string' ? answer.request_id : null
    const waiter = id === null ? undefined : this.awaiting.get(id)
    if (id === null || answer === undefined || waiter === undefined) return
    this.awaiting.delete(id)
    waiter.answered()
    waiter.resolve(answer)
  }
}
