import { randomUUID } from 'node:crypto'
import { UUID_RE } from '@shared/domain/ids'
import { isRecord } from '@shared/guards'
import { isNothingToDo } from '@shared/noteLabels'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { ChatClosings, startFailureNote, turnEndText } from './chatClosings'
import { namedByUser } from './namedByUser'
import { exitReason } from './residentExit'
import { residentFlags, type ResidentLaunch } from './residentFlags'
import { updateAttention } from './updateAttention'
import { type CardAnswer, type ResidentMessage, type ResidentPermissionRequest, type ResidentTurnOrigin } from '@shared/domain/residents'
import type { BackgroundTask } from '@shared/backgroundTasks'
import type { DeathCause, ProcessIsolation } from '../exec/processIsolation'
import { spawnLoginShell, type LoginShellSpawn, type PipedLoginShell } from '../exec/spawnLoginShell'
import { rateLimitsOf, type ReportedLimits } from '../chat/rateLimits'
import { backgroundTasksOf, controlLine, parseLine, permissionReply, permissionRequestOf, replayedTextsOf, userLine, type Line, type PendingPermission } from '../chat/protocol'
import { EMIT_EVERY_MS, INTERRUPT_SETTLE_MS, STDERR_TAIL, STOP_GRACE_MS } from '../chat/chatSession'
import { log } from '../log/logger'
import { activityForTool, backgroundActivity, clipActivity, permissionSummary, THINKING, WRITING } from './activity'
import { TOOL_WAIT_MS, type ResidentSpace } from './residentSpace'
import { stricter, TurnOrigins } from './turnOrigins'

export interface ResidentChatDeps {
  space: ResidentSpace
  /** What the user calls it, for "‹name› stopped unexpectedly". */
  name: () => string
  claudeBin: () => string | undefined
  /** The default account's launch environment (`AccountService.launchEnv`). */
  env: () => Record<string, string> | Promise<Record<string, string>>
  launch: () => Promise<ResidentLaunch>
  titleOf: (sessionId: string) => string | null
  onMessage: (message: ResidentMessage) => void
  /** The turn started or ended, or what it is doing changed. */
  onActivity: () => void
  /** A turn ended: what started it and its final assistant text ('' for none). */
  onTurnEnded?: (origin: ResidentTurnOrigin, text: string, quiet: string | null) => void
  /** A turn is about to start with `origin`: called before its first message is written to claude, never for a turn claude opens itself. */
  onTurnStarting?: (origin: ResidentTurnOrigin) => void
  spawn?: LoginShellSpawn
  /** Runs its claude apart from Apiary, named by the resident's id, so a memory kill takes it alone. */
  isolation?: { isolation: ProcessIsolation; residentId: string }
  /** Its claude died of a kill Apiary did not send, while not being stopped: the service decides whether to start it again. */
  onKilled?: (cause: DeathCause) => void
  /** Its claude reported the account's limits (`rate_limit_event`). */
  onLimits?: (limits: ReportedLimits) => void
}

function newTurn(ownStartAttentionWrites: number | null, origin: ResidentTurnOrigin): Turn {
  return { message: { id: randomUUID(), role: 'assistant', text: '', at: Date.now(), streaming: true }, streamed: false, ownStartAttentionWrites, origin, trigger: null }
}

/** Origins whose answer the person did not ask for: Apiary's own wakes and notes. */
const SELF_STARTED: readonly ResidentTurnOrigin[] = ['proactive', 'note', 'cycle']

/** How a send differs from the person typing in the popup: what the history shows, and what started the turn. */
export interface SendShape {
  /** The history shows this instead of what claude is sent. */
  shown?: string
  via?: 'slack'
  note?: true
  origin?: ResidentTurnOrigin
}


/** A tool use claude waits on (answered over stdin), or a question main asked itself (`askUser`, answered by `settle`). */
type Waiting =
  | { request: ResidentPermissionRequest; pending: PendingPermission; settle?: undefined }
  | { request: ResidentPermissionRequest; pending?: undefined; settle: (answer: CardAnswer) => void }

interface Turn {
  message: ResidentMessage
  /** Text came as stream deltas, so the whole `assistant` message repeats it. */
  streamed: boolean
  /** Set for a turn claude started with nothing sent (a background task ended): the space's attention write count when it opened. */
  ownStartAttentionWrites: number | null
  /** What started it; a message that joins the turn does not change it. */
  origin: ResidentTurnOrigin
  /** The note that opened this turn, when one did: hidden with the answer if the turn found nothing to do. */
  trigger: { id: string; label: string } | null
}

/**
 * One resident's long-lived `claude` (stream-json), and the chat the popup shows. The history is
 * Apiary's own (`history.json`); claude's memory of the conversation is its session, resumed by id.
 */
export class ResidentChat {
  private proc: PipedLoginShell | null = null
  private starting: Promise<PipedLoginShell> | null = null
  private stopping = false
  private readonly closings = new ChatClosings()
  private buffer = ''
  private stderr = ''
  private messages: ResidentMessage[]
  private turn: Turn | null = null
  /** Lines written and not yet answered; a turn claude opens itself after a background task reports `lastOrigin`. */
  private readonly origins = new TurnOrigins()
  private activityText: string | null = null
  private emitTimer: NodeJS.Timeout | null = null
  private interruptId: string | null = null
  /** Tool uses claude is waiting on the user for, by request id, oldest first. */
  private readonly waiting = new Map<string, Waiting>()
  /** claude's last `background_tasks_changed` list; emptied when the process goes. */
  private background: BackgroundTask[] = []
  /** When the last turn ended (or the process started): the idle stop counts from here. */
  lastActive = Date.now()

  constructor(private readonly deps: ResidentChatDeps) {
    this.messages = deps.space.loadHistory()
  }

  history(): ResidentMessage[] { return this.messages }
  /** What started the latest turn a message opened, as the turn guard holds it (`TurnOrigins`); null before any. */
  get lastOrigin(): ResidentTurnOrigin | null { return this.origins.last }
  get running(): boolean { return this.proc !== null || this.starting !== null }
  /** A turn runs. Background tasks alone do not make it busy: claude takes a message then. */
  get busy(): boolean { return this.turn !== null }
  /** A turn runs, or claude's background tasks do. */
  get working(): boolean { return this.turn !== null || this.background.length > 0 }
  /** Its claude is being started and is not up yet. */
  get launching(): boolean { return this.starting !== null }
  /** What the turn is doing, or what the background tasks are, or null when neither runs. */
  activity(): string | null {
    return this.turn === null ? backgroundActivity(this.background.map((t) => t.description)) : this.activityText
  }
  backgroundTasks(): string[] { return this.background.map((t) => t.description) }
  permissions(): ResidentPermissionRequest[] { return [...this.waiting.values()].map((w) => w.request) }

  /** The resident's own words for what it is doing (`set_activity`), until its next tool call or the turn's end. */
  setOwnActivity(text: string): void {
    if (this.turn !== null) this.setActivity(clipActivity(text))
  }

  /** Allows or denies a waiting tool use, with the reply chat mode sends. An unknown id is ignored: it was answered or cancelled. */
  answerPermission(requestId: string, allow: boolean): void {
    const waiting = this.waiting.get(requestId)
    if (waiting?.settle !== undefined) {
      this.waiting.delete(requestId)
      waiting.settle(allow ? 'allow' : 'deny')
      this.deps.onActivity()
      return
    }
    if (waiting === undefined || this.proc === null) return
    const reply = permissionReply(requestId, allow ? { behavior: 'allow' } : { behavior: 'deny' }, waiting.pending)
    this.waiting.delete(requestId)
    this.proc.child.stdin.write(`${JSON.stringify(reply)}\n`)
    this.deps.onActivity()
  }

  /**
   * Shows the user a permission card that main itself asks (an `approve_mr` call) and resolves with
   * their answer; unanswered when `waitMs` passes first (the card is taken down) or the chat stops.
   * The summary is main's own words, never the agent's.
   */
  askUser(tool: string, summary: string, waitMs: number | null): Promise<CardAnswer> {
    const requestId = randomUUID()
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | null = null
      const settle = (answer: CardAnswer): void => {
        if (timer !== null) clearTimeout(timer)
        resolve(answer)
      }
      this.waiting.set(requestId, { request: { requestId, tool, summary }, settle })
      if (waitMs !== null) {
        timer = setTimeout(() => {
          if (!this.waiting.delete(requestId)) return
          resolve('unanswered')
          this.deps.onActivity()
        }, waitMs)
      }
      this.deps.onActivity()
    })
  }

  /** Whether a message the person typed in this chat names MR `iid` (`namedByUser`). */
  userNamed(iid: number): boolean { return namedByUser(this.messages, iid) }

  /** Denies every question main asked: nobody is left to answer them. */
  private denyAsked(): void {
    for (const [id, w] of this.waiting) {
      if (w.settle === undefined) continue
      this.waiting.delete(id)
      w.settle('unanswered')
    }
  }

  /** Adds a finished assistant message no model wrote (a quick action's output). */
  appendAssistant(text: string): void {
    this.add({ id: randomUUID(), role: 'assistant', text, at: Date.now(), streaming: false })
  }

  /** Adds the person's choice of a quick action, by its label, so the chat shows what was asked. */
  appendAction(label: string): void {
    this.add({ id: randomUUID(), role: 'user', text: label, at: Date.now(), streaming: false, action: true })
  }

  /** An Apiary tool this resident called, as the MCP server saw it: the same words as its tool-use line. */
  toolCalled(name: string, input: unknown): void {
    if (this.turn !== null) this.setActivity(activityForTool(`mcp__apiary__${name}`, input, this.deps.titleOf))
  }

  /** Starts claude ahead of the first message (a warm start); a no-op while it runs. */
  async start(): Promise<void> { await this.ensureRunning() }

  /** `doing` is what the turn says until claude's first tool use or text (a quick action's words). */
  async send(text: string, doing: string | null = null, shape: SendShape = {}): Promise<void> {
    const sent: ResidentMessage = {
      id: randomUUID(), role: 'user', text: shape.shown ?? text, at: Date.now(), streaming: false,
      ...(shape.via !== undefined ? { via: shape.via } : {}), ...(shape.note === true ? { note: true as const } : {}),
    }
    this.add(sent)
    const asked = shape.origin ?? 'user'
    // As close as the strictest unanswered line; one that joins a less guarded turn closes its guard for the rest of it.
    const origin = this.origins.written(asked, text)
    const reopen = this.turn === null || stricter(this.turn.origin, origin) !== this.turn.origin
    const fresh = this.turn === null
    this.turn ??= newTurn(null, origin)
    if (fresh && shape.note === true) this.turn.trigger = { id: sent.id, label: sent.text }
    if (reopen) { this.turn.origin = origin; this.origins.opened(origin) }
    this.activityText = doing === null ? null : clipActivity(doing)
    this.deps.onActivity()
    try {
      const proc = await this.ensureRunning()
      if (reopen) this.deps.onTurnStarting?.(origin)
      proc.child.stdin.write(`${JSON.stringify(userLine(text))}\n`)
    } catch (e) {
      this.origins.unwritten(text)
      this.endTurn(startFailureNote(this.deps.name(), e))
    }
  }

  /** Stops the turn; if claude ends nothing (no turn was running), the turn is ended here. */
  interrupt(): void {
    if (this.proc === null || this.turn === null) { if (this.turn !== null) this.endTurn(null); return }
    this.interruptId = randomUUID()
    this.proc.child.stdin.write(`${JSON.stringify(controlLine(this.interruptId, { subtype: 'interrupt' }))}\n`)
  }

  /**
   * Ends the process: SIGTERM, then SIGKILL after a grace period. A running turn ends as it got. A
   * message sent meanwhile starts claude again once this is done, unless the stop is `final` (the
   * resident turned off): then it is answered that the resident stopped.
   */
  async stop(opts: { final?: boolean } = {}): Promise<void> {
    await this.closings.run(() => this.stopProcess(), opts.final === true)
  }

  /** The resident turned back on after a final stop: a message sent meanwhile is answered. */
  reopen(): void { this.closings.reopen() }

  /** A final stop after which this chat never starts claude again: quit, or the resident removed. */
  async close(): Promise<void> {
    this.closings.closeForGood()
    await this.stop({ final: true })
  }

  private async stopProcess(): Promise<void> {
    if ([...this.waiting.values()].some((w) => w.settle !== undefined)) {
      this.denyAsked()
      this.deps.onActivity()
    }
    const starting = this.starting
    if (this.proc === null && starting !== null) await ignoreErrorsAsync(() => starting, 'a start that failed left no process to stop')
    const proc = this.proc
    if (proc === null) return
    this.stopping = true
    proc.child.stdin.end()
    await proc.stop(STOP_GRACE_MS)
  }

  /** Stops claude and starts it again on the same session, so launch flags and permissions are read afresh. */
  async restart(): Promise<void> {
    await this.stop()
    this.appendAssistant('Restarted.')
    await this.ensureRunning()
    this.deps.onActivity()
  }

  /** Drops history written before `cutoffMs` (epoch) from memory and disk alike, so the next write cannot bring it back; returns how many went. */
  pruneOlderThan(cutoffMs: number): number {
    const kept = this.messages.filter((m) => m.at >= cutoffMs)
    const dropped = this.messages.length - kept.length
    if (dropped > 0) {
      this.messages = kept
      this.deps.space.saveHistory(kept)
    }
    return dropped
  }

  /** Forgets the conversation: the process, the visible history and claude's session id. */
  async clear(): Promise<void> {
    await this.closings.run(async () => {
      await this.stopProcess()
      this.turn = null
      this.messages = []
      this.deps.space.saveHistory([])
      this.deps.space.setClaudeSessionId(null)
    }, true)
    this.deps.onActivity()
  }

  /** A process being stopped takes nothing more: a message sent then waits for the stop to finish and goes to the next one. */
  private ensureRunning(): Promise<PipedLoginShell> {
    const proc = this.proc
    if (proc !== null && !this.stopping) return Promise.resolve(proc)
    this.starting ??= (async () => {
      await this.closings.beforeStart(proc?.exited ?? null)
      return this.spawn()
    })().finally(() => { this.starting = null })
    return this.starting
  }

  private async spawn(): Promise<PipedLoginShell> {
    const launch = await this.deps.launch()
    this.deps.space.ensure()
    // A new claude starts closed: it reads no earlier run's origin until a turn of its own opens it.
    this.deps.onTurnStarting?.('proactive')
    const stored = this.deps.space.claudeSessionId()
    const resume = stored !== null && UUID_RE.test(stored) ? stored : null
    const proc = spawnLoginShell({
      command: { bin: this.deps.claudeBin() ?? 'claude', flags: residentFlags(launch, resume) },
      cwd: this.deps.space.dir,
      extraEnv: { ...(await this.deps.env()), MCP_TOOL_TIMEOUT: String(TOOL_WAIT_MS) },
      ...(this.deps.isolation !== undefined
        ? { isolate: { isolation: this.deps.isolation.isolation, owner: { kind: 'resident' as const, ref: this.deps.isolation.residentId } } }
        : {}),
    }, this.deps.spawn)
    this.proc = proc
    this.stopping = false
    this.buffer = ''
    this.stderr = ''
    this.lastActive = Date.now()
    proc.child.stdout.setEncoding('utf8')
    proc.child.stdout.on('data', (chunk: string) => { this.read(chunk) })
    proc.child.stderr.setEncoding('utf8')
    proc.child.stderr.on('data', (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL) })
    proc.child.stdin.on('error', () => {})
    void proc.exited.then((exit) => { this.exited(proc, exitReason(exit, this.stderr), exit.cause ?? null) })
    log.info('residents', 'started', { pid: proc.child.pid ?? null, resumed: resume !== null })
    return proc
  }

  private exited(proc: PipedLoginShell, reason: string, cause: DeathCause | null): void {
    if (this.proc !== proc) return
    this.proc = null
    this.denyAsked()
    if (this.starting === null) this.origins.lost()
    if (this.waiting.size > 0 || this.background.length > 0) { this.waiting.clear(); this.background = []; this.deps.onActivity() }
    if (this.stopping) {
      // A start waiting on this exit owns the turn: the message that opened it goes to the next process.
      if (this.turn !== null && this.starting === null) this.endTurn(null)
      return
    }
    log.warn('residents', 'exited', { reason: cause === null ? reason : `killed (${cause})` })
    if (this.turn !== null) this.endTurn(`${this.deps.name()} stopped unexpectedly: ${reason}`)
    if (cause !== null) this.deps.onKilled?.(cause)
  }

  private read(chunk: string): void {
    this.buffer += chunk
    let newline: number
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = parseLine(this.buffer.slice(0, newline))
      this.buffer = this.buffer.slice(newline + 1)
      if (line !== null) this.consume(line)
    }
  }

  private consume(line: Line): void {
    const limits = rateLimitsOf(line)
    if (limits !== null) { this.deps.onLimits?.(limits); return }
    if (typeof line.session_id === 'string' && UUID_RE.test(line.session_id) && (line.type === 'result' || (line.type === 'system' && line.subtype === 'init'))) {
      if (this.deps.space.claudeSessionId() !== line.session_id) this.deps.space.setClaudeSessionId(line.session_id)
    }
    if (line.type === 'control_response') { this.settleInterrupt(line); return }
    if (line.type === 'control_request') { this.permissionAsked(line); return }
    if (line.type === 'control_cancel_request') {
      if (typeof line.request_id === 'string' && this.waiting.delete(line.request_id)) this.deps.onActivity()
      return
    }
    if (line.type === 'system' && line.subtype === 'background_tasks_changed' && Array.isArray(line.tasks)) {
      this.background = backgroundTasksOf(line.tasks, this.background, Date.now())
      this.deps.onActivity()
      return
    }
    // A subagent's messages carry the tool use they belong to; only the resident's own are its answer.
    const own = line.parent_tool_use_id === null || line.parent_tool_use_id === undefined
    if (line.type === 'stream_event' && own) { this.openOwnTurn(); this.streamed(line.event); return }
    if (line.type === 'assistant' && own) { this.openOwnTurn(); this.assistant(line.message); return }
    const replayed = replayedTextsOf(line)
    if (replayed !== null) { for (const text of replayed) this.origins.replayed(text); return }
    if (line.type === 'result') this.origins.answered()
    if (line.type === 'result') this.endTurn(this.turn?.message.text === '' && typeof line.result === 'string' ? line.result : null)
  }

  /** Output with no turn open is a turn claude started on its own (a background task ended): it opens one, as `send` does. */
  private openOwnTurn(): void {
    if (this.turn !== null) return
    this.turn = newTurn(this.deps.space.attentionWrites, this.lastOrigin ?? 'own')
    this.activityText = null
    this.deps.onActivity()
  }

  private streamed(event: unknown): void {
    const turn = this.turn
    if (turn === null || !isRecord(event)) return
    const block = event.type === 'content_block_start' && isRecord(event.content_block) ? event.content_block.type : null
    if (block === 'thinking') this.setActivity(THINKING)
    if (block === 'text' && turn.message.text !== '') this.append('\n\n')
    if (event.type === 'content_block_delta' && isRecord(event.delta) && event.delta.type === 'text_delta' && typeof event.delta.text === 'string') {
      turn.streamed = true
      this.append(event.delta.text)
      this.setActivity(WRITING)
    }
  }

  private assistant(message: unknown): void {
    const turn = this.turn
    if (turn === null || !isRecord(message) || !Array.isArray(message.content)) return
    for (const block of message.content) {
      if (!isRecord(block)) continue
      if (block.type === 'tool_use' && typeof block.name === 'string') this.setActivity(activityForTool(block.name, block.input, this.deps.titleOf))
      if (block.type === 'text' && typeof block.text === 'string' && !turn.streamed) {
        this.append(turn.message.text === '' ? block.text : `\n\n${block.text}`)
      }
    }
    turn.streamed = false
  }

  private permissionAsked(line: Line): void {
    const asked = permissionRequestOf(line)
    if (asked === null || this.waiting.has(asked.request.requestId)) return
    const { requestId, toolName } = asked.request
    this.waiting.set(requestId, { request: { requestId, tool: toolName, summary: permissionSummary(toolName, asked.request.input) }, pending: asked.pending })
    this.deps.onActivity()
  }

  private settleInterrupt(line: Line): void {
    const response = isRecord(line.response) ? line.response : {}
    if (this.interruptId === null || response.request_id !== this.interruptId) return
    this.interruptId = null
    const turn = this.turn
    setTimeout(() => { if (this.turn === turn && turn !== null) this.endTurn(null) }, INTERRUPT_SETTLE_MS)
  }

  private add(message: ResidentMessage): void {
    this.messages = [...this.messages, message]
    this.deps.space.saveHistory(this.messages)
    this.deps.onMessage(message)
  }

  private setActivity(text: string): void {
    if (this.activityText === text) return
    this.activityText = text
    this.deps.onActivity()
  }

  private append(text: string): void {
    const turn = this.turn
    if (turn === null) return
    turn.message = { ...turn.message, text: turn.message.text + text }
    this.emitTimer ??= setTimeout(() => {
      this.emitTimer = null
      if (this.turn === turn) this.deps.onMessage(turn.message)
    }, EMIT_EVERY_MS)
  }

  /** Ends the running turn: its message is saved as it got, with `note` (an error) when it has no text. */
  private endTurn(note: string | null): void {
    const turn = this.turn
    if (turn === null) return
    this.turn = null
    this.activityText = null
    if (this.emitTimer !== null) { clearTimeout(this.emitTimer); this.emitTimer = null }
    const text = turnEndText(turn.message.text, note)
    this.lastActive = Date.now()
    const quiet = turn.trigger !== null && note === null && SELF_STARTED.includes(turn.origin) && isNothingToDo(text) ? turn.trigger : null
    if (text !== '') {
      const done: ResidentMessage = { ...turn.message, text, at: Date.now(), streaming: false, ...(quiet === null ? {} : { quiet: true as const }) }
      this.messages = [...this.messages, done]
      if (quiet !== null) this.hideTrigger(quiet.id)
      this.deps.space.saveHistory(this.messages)
      this.deps.onMessage(done)
      // The person did not ask for this answer, so the badge says there is one, unless the resident said itself.
      if (turn.ownStartAttentionWrites === this.deps.space.attentionWrites) this.deps.space.setAttention(updateAttention(this.deps.space.attention(), done.id))
    }
    this.deps.onActivity()
    this.deps.onTurnEnded?.(turn.origin, text, quiet === null ? null : quiet.label)
  }

  private hideTrigger(id: string): void {
    const at = this.messages.findIndex((m) => m.id === id)
    const trigger = this.messages[at]
    if (trigger === undefined) return
    const hidden: ResidentMessage = { ...trigger, quiet: true }
    this.messages = this.messages.map((m, i) => (i === at ? hidden : m))
    this.deps.onMessage(hidden)
  }
}
