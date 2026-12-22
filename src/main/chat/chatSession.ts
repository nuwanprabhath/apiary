import { randomUUID } from 'node:crypto'
import { asSessionId, UUID_RE, type AccountId, type SessionId } from '@shared/domain/ids'
import {
  emptyChatState, type ChatDecision, type ChatEffort, type ChatElicitationAnswer, type ChatModel, type ChatPermissionMode, type ChatState,
} from '@shared/domain/chat'
import type { DeathCause } from '../exec/processIsolation'
import type { PipedLoginShell } from '../exec/spawnLoginShell'
import type { LaunchExtra, LaunchPolicy } from '../pty/resumeCommand'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { mcpControl, mcpServersOf, mcpSignInOf } from './mcpProtocol'
import { rateLimitsOf, type ReportedLimits } from './rateLimits'
import {
  appliedOf, commandsOf, contextUsageOf, elicitationReply, modelsOf, controlLine, parseLine, permissionReply, permissionRequestOf, reduce, userLine, type Line, type PendingPermission,
} from './protocol'

/** How often a burst of streamed text reaches the window: often enough to read as live. */
export const EMIT_EVERY_MS = 120
/** How much of stderr is kept, to say why a process stopped. */
export const STDERR_TAIL = 2000
/** How long a stopped process gets to exit before it is killed outright. */
export const STOP_GRACE_MS = 3000
/**
 * How long after claude answers an interrupt its turn's `result` may still come. A turn it stops
 * ends at once, its `result` right behind the answer; with no turn running, claude answers and
 * sends nothing more (measured on 2.1.302).
 */
export const INTERRUPT_SETTLE_MS = 2000
/** The end of a turn claude never ended, applied as its own `result` would be. */
const SETTLED_BY_STOP = { type: 'result', subtype: 'error_during_execution', is_error: true } as const


/** What a chat was started with, kept so it can be started again under another account. */
export interface ChatLaunch {
  cwd: string
  /** `extra`: the playbook flags it was started with (`PlaybookLaunch.prepare`). */
  opts: { model?: ChatModel; permissionMode?: ChatPermissionMode; effort?: ChatEffort; fresh?: true; forkOf?: SessionId; extra?: LaunchExtra; policy?: LaunchPolicy }
  account: AccountId
}

/**
 * One session's `claude` process in chat mode. Turns its stdout into `ChatState` (protocol.ts does
 * the reading) and the window's actions into lines on its stdin.
 */
/** The reason in a control request's error answer. */
function errorOf(answer: Line): string {
  return typeof answer.error === 'string' && answer.error !== '' ? answer.error : 'claude did not answer'
}

/** A line longer than this (in characters) is dropped: no stream-json event is that large. */
export const MAX_STREAM_LINE_CHARS = 64 * 1024 * 1024

/**
 * Splits a stream into lines in time linear in its length: the unterminated tail is kept as parts,
 * and only each new chunk is searched for a newline.
 */
export class LineBuffer {
  /** Characters searched for a newline so far. */
  scanned = 0
  private parts: string[] = []
  private length = 0
  private discarding = false

  constructor(private readonly onDropped: (length: number) => void = () => {}) {}

  push(chunk: string): string[] {
    const lines: string[] = []
    let start = 0
    for (;;) {
      const newline = chunk.indexOf('\n', start)
      this.scanned += (newline < 0 ? chunk.length : newline) - start
      if (newline < 0) break
      const piece = chunk.slice(start, newline)
      const total = this.length + piece.length
      if (this.discarding || total > MAX_STREAM_LINE_CHARS) {
        this.onDropped(total)
      } else {
        this.parts.push(piece)
        lines.push(this.parts.length === 1 ? piece : this.parts.join(''))
      }
      this.parts = []
      this.length = 0
      this.discarding = false
      start = newline + 1
    }
    const rest = start === 0 ? chunk : chunk.slice(start)
    if (rest === '') return lines
    this.length += rest.length
    if (this.discarding) return lines
    if (this.length > MAX_STREAM_LINE_CHARS) {
      this.parts = []
      this.discarding = true
    } else this.parts.push(rest)
    return lines
  }
}

export class ChatSession {
  /** Set by `ChatManager.start`, which owns what a process was launched with. */
  launch: ChatLaunch | null = null
  private state: ChatState
  private readonly pending = new Map<string, PendingPermission>()
  private readonly lines = new LineBuffer((length) => { log.warn('chat', `dropped an output line of ${length} characters`) })
  private stderr = ''
  private emitTimer: NodeJS.Timeout | null = null
  /** Set by `stop()`: an exit we asked for is never an error, whatever code claude exits with
   *  (it exits 143 on SIGTERM rather than dying of the signal). */
  private stopping = false
  private readonly exited: Promise<void>
  /** Our own control requests waiting for claude's `control_response`, by request id. */
  private readonly awaiting = new Map<string, (response: Line) => void>()
  /** Queued messages whose Send now stopped a turn: written when its result arrives, not into it. */
  private readonly sendNowIds = new Set<string>()

  constructor(
    public sessionId: SessionId,
    private readonly proc: PipedLoginShell,
    private readonly onChange: (state: ChatState) => void,
    /** Claude moved the chat onto a new session (`/clear`); the manager re-files it. */
    private readonly onRekey: (from: SessionId, to: SessionId) => void = () => {},
    /** Claude reported the account's limits (`rate_limit_event`). */
    private readonly onLimits: (limits: ReportedLimits) => void = () => {},
  ) {
    // Ready to take a message the moment it exists: stdin is buffered until claude reads it.
    this.state = { ...emptyChatState(sessionId), status: 'idle' }
    const child = proc.child
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { this.read(chunk) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL) })
    // A write after the process has gone is reported here rather than thrown at the caller.
    child.stdin.on('error', () => {})
    // claude's model list (what the picker offers) comes in its answer to `initialize`.
    // `request` never rejects (it resolves an error line instead), so what `fireAndForget` can log
    // here is the handler itself throwing.
    // `promptSuggestions` asks for a `prompt_suggestion` after each turn, as the VS Code extension does.
    fireAndForget(this.request({ subtype: 'initialize', promptSuggestions: true }).then((r) => {
      const models = modelsOf(r.response)
      const commands = commandsOf(r.response)
      this.update({ ...this.state, models: models ?? this.state.models, commands: commands ?? this.state.commands }, true)
      // The ring shows from the start: a resumed session's context is already full of it.
      this.refreshContext()
    }), 'chat')
    // `exited` settles on the process ending *or* failing to start (`spawnLoginShell`), so a chat
    // whose shell cannot be run still ends as `exited` rather than leaving `stop()` waiting.
    this.exited = proc.exited.then(({ code, signal, error, cause }) => {
      const clean = error === undefined && (this.stopping || code === 0)
      this.update({
        ...this.state,
        status: 'exited',
        streaming: null,
        turnStartedAt: null,
        permissions: [],
        elicitations: [],
        error: clean ? null : (error !== undefined
          ? `claude could not be started: ${error.message}`
          : (killedText(cause) ?? (this.stderr.trim().split('\n').slice(-3).join('\n') || `claude exited (${String(code ?? signal)})`))),
      }, true)
      for (const reject of this.awaiting.values()) reject({ subtype: 'error', error: 'claude exited' })
      this.awaiting.clear()
    })
  }

  /** Sends a control request and resolves with claude's answer (`response`, `subtype`, `error`). */
  private request(request: Line): Promise<Line> {
    const id = randomUUID()
    return new Promise((resolve) => {
      this.awaiting.set(id, resolve)
      try {
        this.write(controlLine(id, request))
      } catch {
        this.awaiting.delete(id)
        resolve({ subtype: 'error', error: 'This chat has stopped' })
      }
    })
  }

  /** Re-reads which model and effort are really in effect — after init, and after any change. */
  private refreshApplied(): void {
    fireAndForget(this.request({ subtype: 'get_settings' }).then((r) => {
      if (r.subtype !== 'success') return
      const { model, effort } = appliedOf(r.response)
      this.update({ ...this.state, model: model ?? this.state.model, effort }, true)
    }), 'chat')
  }

  get current(): ChatState { return this.state }
  get running(): boolean { return this.state.status !== 'exited' }

  send(text: string): void {
    this.write(userLine(text))
    this.update({
      ...this.state,
      status: 'busy',
      error: null,
      promptSuggestion: null,
      turnStartedAt: this.state.turnStartedAt ?? Date.now(),
      queued: [...this.state.queued, { id: randomUUID(), text, sentAt: Date.now() }],
    }, true)
  }

  /** Mid-turn, a written message would join that turn, so the turn is stopped and the message follows its result. */
  sendNow(queuedId: string): void {
    const entry = this.state.queued.find((q) => q.id === queuedId)
    if (entry === undefined) return
    if (this.state.status === 'busy') {
      this.interrupt()
      this.sendNowIds.add(queuedId)
      return
    }
    this.write(userLine(entry.text))
    this.update({
      ...this.state,
      status: 'busy',
      error: null,
      turnStartedAt: this.state.turnStartedAt ?? Date.now(),
    }, true)
  }

  /** Read before reduce drops local commands from the queue at a result. */
  private takeSendNow(state: ChatState): string[] {
    const texts = state.queued.filter((q) => this.sendNowIds.has(q.id)).map((q) => q.text)
    this.sendNowIds.clear()
    return texts
  }

  private startSendNow(state: ChatState, texts: string[]): ChatState {
    if (texts.length === 0 || !this.writable) return state
    for (const text of texts) this.write(userLine(text))
    return { ...state, status: 'busy', error: null, turnStartedAt: Date.now() }
  }

  /** Re-reads how full the context is — at the start, and after every turn. The window's size is
   *  only otherwise known from a turn's `result`, which a long first turn keeps the ring waiting for. */
  private refreshContext(): void {
    fireAndForget(this.request({ subtype: 'get_context_usage' }).then((r) => {
      const usage = r.subtype === 'success' ? contextUsageOf(r.response) : null
      if (usage !== null) this.update({ ...this.state, contextUsed: usage.used, contextWindow: usage.window }, true)
    }), 'chat')
  }

  /**
   * Stops the turn. Apiary marks a chat busy as it sends, so a message claude takes in without
   * ending a turn (a local command on some versions) leaves it busy with nothing running, and the
   * interrupt then gets an answer and no `result`. If the same turn is still busy a moment after
   * the answer, it is ended here as its `result` would end it, held Send-now messages included.
   */
  interrupt(): void {
    const turn = this.state.turnStartedAt
    fireAndForget(this.request({ subtype: 'interrupt' }).then(async () => {
      await new Promise((r) => setTimeout(r, INTERRUPT_SETTLE_MS))
      if (this.state.status !== 'busy' || this.state.turnStartedAt !== turn) return
      this.update(this.consume(SETTLED_BY_STOP, this.state).next, true)
    }), 'chat')
  }

  /**
   * Does what the MCP card asked (nothing for `status`), then reads the servers as they are after it.
   * Rejects with claude's own reason, e.g. reconnecting a disabled server.
   */
  async mcp(request: McpRequest): Promise<McpAnswer> {
    let signIn = null
    if (request.kind !== 'status') {
      const done = await this.request(mcpControl(request))
      if (done.subtype !== 'success') throw new Error(errorOf(done))
      if (request.kind === 'authenticate') signIn = mcpSignInOf(request.server, done.response)
    }
    const status = await this.request(mcpControl({ kind: 'status' }))
    const servers = status.subtype === 'success' ? mcpServersOf(status.response) : null
    if (servers === null) throw new Error(errorOf(status))
    return { servers, signIn }
  }

  setPermissionMode(mode: ChatPermissionMode): void {
    this.write(controlLine(randomUUID(), { subtype: 'set_permission_mode', mode }))
    this.update({ ...this.state, permissionMode: mode }, true)
  }

  setModel(model: ChatModel): void {
    void this.request({ subtype: 'set_model', model }).then(() => { this.refreshApplied() })
  }

  /** Stops one background task; claude's list follows with `background_tasks_changed`. */
  async stopTask(taskId: string): Promise<void> {
    const answer = await this.request({ subtype: 'stop_task', task_id: taskId })
    if (answer.subtype !== 'success') throw new Error(errorOf(answer))
  }

  setEffort(effort: ChatEffort): void {
    void this.request({ subtype: 'apply_flag_settings', settings: { effortLevel: effort } }).then(() => { this.refreshApplied() })
  }

  respond(requestId: string, decision: ChatDecision): void {
    const pending = this.pending.get(requestId)
    if (pending === undefined) return
    const reply = permissionReply(requestId, decision, pending)
    this.pending.delete(requestId)
    this.write(reply)
    this.update({ ...this.state, permissions: this.state.permissions.filter((p) => p.requestId !== requestId) }, true)
  }

  /**
   * Answers an MCP server's form. Only the form's own fields are sent back: an accepted value the
   * person left out keeps the field's default. An id that is not waiting (answered, cancelled) is ignored.
   */
  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void {
    const form = this.state.elicitations.find((e) => e.requestId === requestId)
    if (form === undefined) return
    const reply = answer.action === 'accept'
      ? elicitationReply(requestId, 'accept', Object.fromEntries(form.fields.map((f) => [f.name, answer.content[f.name] ?? f.default])))
      : elicitationReply(requestId, 'decline')
    this.write(reply)
    this.update({ ...this.state, elicitations: this.state.elicitations.filter((e) => e.requestId !== requestId) }, true)
  }

  /** Ends the process: SIGTERM, then SIGKILL if it has not gone after a grace period. */
  async stop(): Promise<void> {
    if (!this.running) return
    this.stopping = true
    this.proc.child.stdin.end()
    await this.proc.stop(STOP_GRACE_MS)
    await this.exited
  }

  /** False from the moment `stop` ends stdin: a line written then would reach no claude. */
  private get writable(): boolean { return this.running && !this.stopping }

  private write(line: Line): void {
    if (!this.writable) throw new Error('This chat has stopped')
    this.proc.child.stdin.write(`${JSON.stringify(line)}\n`)
  }

  private read(chunk: string): void {
    let next = this.state
    let urgent = false
    for (const line of this.lines.push(chunk)) {
      const event = parseLine(line)
      if (event === null) continue
      const limits = rateLimitsOf(event)
      if (limits !== null) this.onLimits(limits)
      const step = this.consume(event, next)
      next = step.next
      urgent ||= step.urgent
    }
    if (next !== this.state) this.update(next, urgent)
  }

  /** One line of claude's output applied to `current`: the state after it, and whether to show it at once. */
  private consume(event: Line, current: ChatState): { next: ChatState; urgent: boolean } {
    let next = current
    let urgent = false
    if (event.type === 'control_response') {
      const response = event.response as Line | undefined
      const id = typeof response?.request_id === 'string' ? response.request_id : null
      const waiter = id !== null ? this.awaiting.get(id) : undefined
      if (waiter !== undefined && id !== null) { this.awaiting.delete(id); waiter(response ?? {}) }
      return { next, urgent }
    }
    if (event.type === 'system' && event.subtype === 'init') {
      // `/clear` starts a new conversation in the same process: claude says so by initialising
      // under a new session id. Everything after it belongs to that session, not this one.
      if (typeof event.session_id === 'string' && UUID_RE.test(event.session_id) && event.session_id !== this.sessionId) {
        const from = this.sessionId
        const to = asSessionId(event.session_id)
        this.sessionId = to
        next = { ...next, sessionId: to, previousSessionId: from, live: [], thoughts: {}, contextUsed: null }
        this.onRekey(from, to)
        urgent = true
      }
      this.refreshApplied()
      this.refreshContext()
    }
    const prompt = permissionRequestOf(event)
    if (prompt !== null) this.pending.set(prompt.request.requestId, prompt.pending)
    if (event.type === 'control_cancel_request' && typeof event.request_id === 'string') this.pending.delete(event.request_id)
    if (event.type === 'result') this.pending.clear()
    // A permission prompt, a form or the end of a turn is shown at once; streamed text can wait a frame.
    if (prompt !== null || event.type === 'control_request' || event.type === 'control_cancel_request' || event.type === 'result' || event.type === 'system') urgent = true
    const waiting = event.type === 'result' ? this.takeSendNow(next) : []
    next = reduce(next, event)
    if (event.type === 'result') {
      next = this.startSendNow(next, waiting)
      this.refreshContext()
    }
    return { next, urgent }
  }

  /**
   * The one place the state changes. `exited` is final: a reply still in flight when the process
   * ended (`initialize`, `get_settings`) settles afterwards, and must not announce the end twice.
   */
  private update(next: ChatState, now: boolean): void {
    if (this.state.status === 'exited') return
    this.state = { ...next, seq: this.state.seq + 1 }
    if (now) {
      if (this.emitTimer !== null) { clearTimeout(this.emitTimer); this.emitTimer = null }
      this.onChange(this.state)
      return
    }
    this.emitTimer ??= setTimeout(() => {
      this.emitTimer = null
      this.onChange(this.state)
    }, EMIT_EVERY_MS)
  }
}

/**
 * What a chat killed from outside says, in place of claude's last stderr lines (it wrote none).
 * Regent hears it through the driver's `stopped` event and can resume the session by sending to it.
 */
function killedText(cause: DeathCause | null | undefined): string | null {
  if (cause === 'memory') return 'The system stopped this chat to free memory (its out-of-memory killer). Its background tasks stopped with it. Send a message to resume it.'
  if (cause === 'outside') return 'This chat was killed from outside Apiary (SIGKILL), often the system freeing memory. Send a message to resume it.'
  return null
}
