import { randomUUID } from 'node:crypto'
import { asSessionId, UUID_RE, type AccountId, type ProviderId, type SessionId } from '@shared/domain/ids'
import {
  emptyChatState, type ChatDecision, type ChatElicitationAnswer, type ChatModel, type ChatPermissionMode, type ChatState, type EffortId,
} from '@shared/domain/chat'
import type { DeathCause } from '../exec/processIsolation'
import { CHAT_STOPPED } from '../providers/program/words'
import type { LaunchExtra, LaunchPolicy } from '../providers/types'
import { fireAndForget } from '../log/fireAndForget'
import { plainAnswer } from '@shared/permissionOptions'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { ClaudeProcess, EMIT_EVERY_MS, type ClaudeExit, type ClaudeRun } from './claudeProcess'
import { mcpControl, mcpServersOf, mcpSignInOf } from './mcpProtocol'
import { LimitedTurn, type ReportedLimits } from './rateLimits'
import { UnreadTurn } from './unreadTurn'
import {
  appliedOf, commandsOf, contextUsageOf, elicitationReply, isNoticeResult, modelsOf, controlLine, permissionReply, permissionRequestOf, reduce, userLine, withoutModeChange, type Line, type PendingPermission,
} from './protocol'

/** The end of a turn claude never ended, applied as its own `result` would be. */
const SETTLED_BY_STOP = { type: 'result', subtype: 'error_during_execution', is_error: true } as const

/** What a chat was started with, kept so it can be started again under another account. */
export interface ChatLaunch {
  cwd: string
  /** `extra`: the playbook flags it was started with (`PlaybookLaunch.prepare`). */
  opts: { model?: ChatModel; permissionMode?: ChatPermissionMode; effort?: EffortId; fresh?: true; forkOf?: SessionId; extra?: LaunchExtra; policy?: LaunchPolicy }
  /** Null for a provider without accounts. */
  account: AccountId | null
  provider: ProviderId
}

/** The reason in a control request's error answer. */
function errorOf(answer: Line): string {
  return typeof answer.error === 'string' && answer.error !== '' ? answer.error : 'claude did not answer'
}

/**
 * One session's chat. Turns what its `ClaudeProcess` prints into `ChatState` (protocol.ts does the
 * reading) and the window's actions into lines for it.
 */
export class ChatSession {
  private state: ChatState
  private readonly pending = new Map<string, PendingPermission>()
  private readonly claude: ClaudeProcess
  private emitTimer: NodeJS.Timeout | null = null
  /** Queued messages whose Send now stopped a turn: written when its result arrives, not into it. */
  private readonly sendNowIds = new Set<string>()
  private readonly limited = new LimitedTurn()
  private readonly unread = new UnreadTurn()

  constructor(
    public sessionId: SessionId,
    /** `keepsMode`: a session with a launch policy, whose cards must not change its permission mode. */
    private readonly run: ClaudeRun & { keepsMode?: boolean },
    private readonly onChange: (state: ChatState) => void,
    /** Claude moved the chat onto a new session (`/clear`); the manager re-files it. */
    private readonly onRekey: (from: SessionId, to: SessionId) => void = () => {},
    /** Claude reported the account's limits (`rate_limit_event`). */
    onLimits: (limits: ReportedLimits) => void = () => {},
  ) {
    // Ready to take a message the moment it exists: stdin is buffered until claude reads it.
    this.state = { ...emptyChatState(sessionId), status: 'idle' }
    this.claude = new ClaudeProcess(run, {
      scope: 'chat', onLimits, onLines: (lines) => { this.read(lines) }, onExit: (exit) => { this.ended(exit) },
    })
    // claude's model list (what the picker offers) comes in its answer to `initialize`.
    // `ClaudeProcess.request` never rejects (it resolves an error line instead), so what `fireAndForget` can log
    // here is the handler itself throwing.
    // `promptSuggestions` asks for a `prompt_suggestion` after each turn, as the VS Code extension does.
    fireAndForget(this.claude.request({ subtype: 'initialize', promptSuggestions: true }).then((r) => {
      const models = modelsOf(r.response)
      const commands = commandsOf(r.response)
      this.update({ ...this.state, models: models ?? this.state.models, commands: commands ?? this.state.commands }, true)
      // The ring shows from the start: a resumed session's context is already full of it.
      this.refreshContext()
    }), 'chat')
  }

  /** An exit `stop` asked for is never an error, whatever code claude exits with (143 on SIGTERM, rather than dying of the signal). */
  private ended({ code, signal, error, cause, stopped, stderr, programMissing }: ClaudeExit): void {
    const clean = error === undefined && (stopped || code === 0)
    // Each message is written to claude at once, so only one that never ran is sure to have read none.
    const left = error !== undefined || programMissing === true ? 'unsent' : 'unsure'
    this.update({
      ...this.state,
      status: 'exited',
      streaming: null,
      turnStartedAt: null,
      permissions: [],
      elicitations: [],
      queued: this.state.queued.map((q) => ({ ...q, left })),
      error: clean ? null : (error !== undefined
        ? `claude could not be started: ${error.message}`
        : (killedText(cause) ?? (stderr.trim().split('\n').slice(-3).join('\n') || `claude exited (${String(code ?? signal)})`))),
      errorCode: !clean && programMissing === true ? 'program-not-found' : null,
    }, true)
  }

  /** Re-reads which model and effort are really in effect — after init, and after any change. */
  private refreshApplied(): void {
    fireAndForget(this.claude.request({ subtype: 'get_settings' }).then((r) => {
      if (r.subtype !== 'success') return
      const { model, effort } = appliedOf(r.response)
      this.update({ ...this.state, model: model ?? this.state.model, effort }, true)
    }), 'chat')
  }

  get current(): ChatState { return this.state }
  get running(): boolean { return this.state.status !== 'exited' }
  get pid(): number | null { return this.claude.pid }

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
    if (texts.length === 0 || !this.claude.writable) return state
    for (const text of texts) this.write(userLine(text))
    return { ...state, status: 'busy', error: null, turnStartedAt: Date.now() }
  }

  /** Re-reads how full the context is — at the start, and after every turn. The window's size is
   *  only otherwise known from a turn's `result`, which a long first turn keeps the ring waiting for. */
  private refreshContext(): void {
    fireAndForget(this.claude.request({ subtype: 'get_context_usage' }).then((r) => {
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
    fireAndForget(this.claude.interrupt().then(() => {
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
      const done = await this.claude.request(mcpControl(request))
      if (done.subtype !== 'success') throw new Error(errorOf(done))
      if (request.kind === 'authenticate') signIn = mcpSignInOf(request.server, done.response)
    }
    const status = await this.claude.request(mcpControl({ kind: 'status' }))
    const servers = status.subtype === 'success' ? mcpServersOf(status.response) : null
    if (servers === null) throw new Error(errorOf(status))
    return { servers, signIn }
  }

  setPermissionMode(mode: ChatPermissionMode): void {
    this.write(controlLine(randomUUID(), { subtype: 'set_permission_mode', mode }))
    this.update({ ...this.state, permissionMode: mode }, true)
  }

  setModel(model: ChatModel): void {
    void this.claude.request({ subtype: 'set_model', model }).then(() => { this.refreshApplied() })
  }

  /** Stops one background task; claude's list follows with `background_tasks_changed`. */
  async stopTask(taskId: string): Promise<void> {
    const answer = await this.claude.request({ subtype: 'stop_task', task_id: taskId })
    if (answer.subtype !== 'success') throw new Error(errorOf(answer))
  }

  setEffort(effort: EffortId): void {
    void this.claude.request({ subtype: 'apply_flag_settings', settings: { effortLevel: effort } }).then(() => { this.refreshApplied() })
  }

  respond(requestId: string, decision: ChatDecision): void {
    const pending = this.pending.get(requestId)
    if (pending === undefined) return
    const reply = permissionReply(requestId, plainAnswer(decision), pending)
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

  async stop(): Promise<void> { await this.claude.stop() }

  /** Throws once the chat is stopping: a line written then would reach no claude. */
  private write(line: Line): void {
    if (!this.claude.writable) throw new Error(CHAT_STOPPED)
    this.claude.write(line)
  }

  private read(lines: Iterable<Line>): void {
    let next = this.state
    let urgent = false
    for (const line of lines) {
      const step = this.consume(this.run.keepsMode === true ? withoutModeChange(line) : line, next)
      next = step.next
      urgent ||= step.urgent
    }
    if (next !== this.state) this.update(next, urgent)
  }

  /** One line of claude's output applied to `current`: the state after it, and whether to show it at once. */
  private consume(event: Line, current: ChatState): { next: ChatState; urgent: boolean } {
    if (isNoticeResult(event)) return { next: current, urgent: false }
    let next = current
    let urgent = false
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
    this.limited.read(event)
    this.unread.read(event, current.status === 'busy')
    if (event.type === 'result') {
      const note = this.unread.take(event)
      next = { ...next, ended: this.limited.take(), live: note === null ? next.live : [...next.live, note] }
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
    this.state = { ...next, ended: next.status === 'busy' ? null : next.ended, seq: this.state.seq + 1 }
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
