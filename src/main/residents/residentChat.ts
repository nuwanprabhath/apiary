import { randomUUID } from 'node:crypto'
import { UUID_RE } from '@shared/domain/ids'
import { isRecord } from '@shared/guards'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { ChatClosings, isStartDropped, startFailureNote, turnEndText } from './chatClosings'
import { quietTrigger, sentMessage, type SendShape } from './residentMessages'
import { exitReason } from './residentExit'
import { ResidentHistory } from './residentHistory'
import { newTurn, type Turn } from './residentTurn'
import { residentFlags, type ResidentLaunch } from './residentFlags'
import { updateAttention } from './updateAttention'
import { type CardAnswer, type ResidentMessage, type ResidentPermissionRequest, type ResidentRefusal, type ResidentTurnOrigin } from '@shared/domain/residents'
import type { BackgroundTask } from '@shared/backgroundTasks'
import type { DeathCause, ProcessIsolation } from '../exec/processIsolation'
import type { LoginShellSpawn } from '../exec/spawnLoginShell'
import type { ReportedLimits } from '../chat/rateLimits'
import { backgroundTasksOf, isLoginRefusal, permissionReply, permissionRequestOf, replayedTextsOf, userLine, type Line } from '../chat/protocol'
import { ClaudeProcess, EMIT_EVERY_MS, type ClaudeExit } from '../chat/claudeProcess'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { activityForTool, backgroundActivity, clipActivity, permissionSummary, THINKING, WRITING } from './activity'
import { TOOL_WAIT_MS, type ResidentSpace } from './residentSpace'
import { stricter } from './turnOrigins'
import { heldLine, type HeldLine } from './heldLines'
import { TurnLines } from './turnLines'
import { ToolRefusals } from './toolRefusals'
import { askCard, denyAsked, type Waiting } from './residentCards'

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
  /** A turn ended: what started it, its final assistant text ('' for none), and whether Claude Code ended it by refusing its login. */
  onTurnEnded?: (origin: ResidentTurnOrigin, text: string, quiet: string | null, loginRefused: boolean) => void
  /** A turn is about to start with `origin`: called before its first message is written to claude, never for a turn claude opens itself. */
  onTurnStarting?: (origin: ResidentTurnOrigin) => void
  spawn?: LoginShellSpawn
  /** Its kind has a turn guard: a person's turn, a note's and a wake's are kept apart (`TurnLines`). */
  guarded?: boolean
  /** Runs its claude apart from Apiary, named by the resident's id, so a memory kill takes it alone. */
  isolation?: { isolation: ProcessIsolation; residentId: string }
  /** Its claude died of a kill Apiary did not send, while not being stopped: the service decides whether to start it again. */
  onKilled?: (cause: DeathCause) => void
  /** Its claude reported the account's limits (`rate_limit_event`). */
  onLimits?: (limits: ReportedLimits) => void
  /** One of its own tool calls came back refused or failed; `novel` when its tool and wording were not seen before. */
  onToolError?: (e: { tool: string; text: string; novel: boolean }) => void
}

/**
 * One resident's `claude` (a `ClaudeProcess`, started again as needed), and the chat the popup shows. The
 * history is Apiary's own (`ResidentHistory`); claude's memory of the conversation is its session, resumed by id.
 */
export class ResidentChat {
  private claude: ClaudeProcess | null = null
  private starting: Promise<ClaudeProcess> | null = null
  private readonly closings = new ChatClosings()
  private readonly messages: ResidentHistory
  private turn: Turn | null = null
  /** The lines held for claude, and those given and not yet answered; a turn claude opens itself after a background task reports `lastOrigin`. */
  private readonly lines: TurnLines
  private activityText: string | null = null
  private emitTimer: NodeJS.Timeout | null = null
  /** Tool uses claude is waiting on the user for, by request id, oldest first. */
  private readonly waiting = new Map<string, Waiting>()
  /** claude's last `background_tasks_changed` list; emptied when the process goes. */
  private background: BackgroundTask[] = []
  private readonly refused = new ToolRefusals()
  /** When the last turn ended (or the process started): the idle stop counts from here. */
  lastActive = Date.now()

  constructor(private readonly deps: ResidentChatDeps) {
    this.messages = new ResidentHistory(deps.space, deps.onMessage)
    this.lines = new TurnLines({
      guarded: deps.guarded === true, notes: deps.space.waitingNotes,
      turnOrigin: () => this.turn?.origin ?? null,
      up: () => this.claude?.writable === true,
      closed: () => this.closings.closed,
      give: (batch) => { this.give(batch) },
    })
  }

  history(): ResidentMessage[] { return this.messages.all() }
  /** What started the latest turn a message opened, as the turn guard holds it (`TurnOrigins`); null before any. */
  get lastOrigin(): ResidentTurnOrigin | null { return this.lines.origins.last }
  get running(): boolean { return this.claude !== null || this.starting !== null }
  /** A turn runs, or a line held for the next one is about to open it. Background tasks alone do not make it busy: claude takes a message then. */
  get busy(): boolean { return this.turn !== null || this.lines.held }
  /** It is busy, or claude's background tasks run. */
  get working(): boolean { return this.busy || this.background.length > 0 }
  /** Its claude is being started and is not up yet. */
  get launching(): boolean { return this.starting !== null }
  /** What the turn is doing, or what the background tasks are, or null when neither runs. */
  activity(): string | null {
    return this.turn === null ? backgroundActivity(this.background.map((t) => t.description)) : this.activityText
  }
  backgroundTasks(): string[] { return this.background.map((t) => t.description) }
  permissions(): ResidentPermissionRequest[] { return [...this.waiting.values()].map((w) => w.request) }

  refusals(): ResidentRefusal[] { return this.refused.list() }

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
    if (waiting === undefined || this.claude === null) return
    const reply = permissionReply(requestId, allow ? { behavior: 'allow' } : { behavior: 'deny' }, waiting.pending)
    this.waiting.delete(requestId)
    this.claude.write(reply)
    this.deps.onActivity()
  }

  /** A permission card main itself asks (`askCard`), resolving with the person's answer. */
  askUser(tool: string, summary: string, waitMs: number | null): Promise<CardAnswer> {
    return askCard(this.waiting, () => { this.deps.onActivity() }, { tool, summary, waitMs })
  }

  /** Whether a message the person typed in this chat names MR `iid` (`namedByUser`). */
  userNamed(iid: number): boolean { return this.messages.userNamed(iid) }

  /** Adds a finished assistant message no model wrote (a quick action's output). */
  appendAssistant(text: string): void { this.messages.appendAssistant(text) }

  /** Adds the person's choice of a quick action, by its label, so the chat shows what was asked. */
  appendAction(label: string): void { this.messages.appendAction(label) }

  /** An Apiary tool this resident called, as the MCP server saw it: the same words as its tool-use line. */
  toolCalled(name: string, input: unknown): void {
    if (this.turn !== null) this.setActivity(activityForTool(`mcp__apiary__${name}`, input, this.deps.titleOf))
  }

  /** Starts claude ahead of the first message (a warm start); a no-op while it runs. */
  async start(): Promise<void> {
    await this.ensureRunning()
    this.lines.next()
  }

  /**
   * `doing` is what the turn says until claude's first tool use or text (a quick action's words). The history shows the
   * message at once; it may be held until the running turn ends (`TurnLines`). Resolves when claude was given it, or
   * with false when it never will be.
   */
  send(text: string, doing: string | null = null, shape: SendShape = {}): Promise<boolean> {
    const sent = sentMessage(randomUUID(), text, shape, Date.now())
    this.messages.add(sent)
    return new Promise((resolve) => { this.lines.add(heldLine(sent, text, doing, shape, resolve)) })
  }

  /** Opens or joins a turn with these lines, and writes them to claude as one message. */
  private give(batch: HeldLine[]): void {
    const { origin, text } = this.lines.written(batch)
    const starting = this.openTurn(origin, batch[0]?.trigger ?? null)
    const doing = batch[0]?.doing ?? null
    this.activityText = doing === null ? null : clipActivity(doing)
    this.deps.onActivity()
    fireAndForget(this.deliver(batch, text, starting), 'residents')
  }

  /** The turn a message opens or joins; its origin when that opens it or closes its guard further, else null. */
  private openTurn(origin: ResidentTurnOrigin, trigger: Turn['trigger']): ResidentTurnOrigin | null {
    // As close as the strictest unanswered line; one that joins a less guarded turn closes its guard for the rest of it.
    const reopen = this.turn === null || stricter(this.turn.origin, origin) !== this.turn.origin
    this.turn ??= newTurn(null, origin, trigger)
    if (!reopen) return null
    this.turn.origin = origin
    this.lines.origins.opened(origin)
    return origin
  }

  /** Writes a message to claude, starting it if need be; `starting` is told first. A claude that cannot start ends the turn saying so. */
  private async deliver(batch: HeldLine[], text: string, starting: ResidentTurnOrigin | null): Promise<void> {
    try {
      let claude = await this.ensureRunning()
      // Stopped between the answer and the write: a held line is for the next one, not lost with this one.
      while (this.deps.guarded === true && claude.stopped) claude = await this.ensureRunning()
      if (starting !== null) this.deps.onTurnStarting?.(starting)
      claude.write(userLine(text))
      this.lines.given(batch, text)
    } catch (e) {
      this.lines.notGiven(batch, text, isStartDropped(e))
      this.endTurn(startFailureNote(this.deps.name(), e))
    }
  }

  /** Stops the turn. The one open as claude answers is ended here if no `result` ends it (no turn was running). */
  interrupt(): void {
    if (this.turn === null) return
    if (this.claude === null) { this.endTurn(null); return }
    let turn: Turn | null = null
    const settled = this.lines.interrupting()
    fireAndForget(this.claude.interrupt(() => { turn = this.turn }).then(() => {
      if (turn !== null && this.turn === turn) this.endTurn(null)
      settled()
    }), 'residents')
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
      denyAsked(this.waiting)
      this.deps.onActivity()
    }
    const starting = this.starting
    if (this.claude === null && starting !== null) await ignoreErrorsAsync(() => starting, 'a start that failed left no process to stop')
    await this.claude?.stop()
  }

  /** Stops claude and starts it again on the same session, so launch flags and permissions are read afresh. */
  async restart(): Promise<void> {
    await this.stop()
    this.appendAssistant('Restarted.')
    await this.start()
    this.deps.onActivity()
  }

  /** Drops history and waiting notes written before `cutoffMs` (`ResidentHistory`); returns how many messages went. */
  pruneOlderThan(cutoffMs: number): number {
    this.deps.space.waitingNotes.pruneOlderThan(cutoffMs)
    return this.messages.pruneOlderThan(cutoffMs)
  }

  /** Forgets the conversation: the process, what is held for it, the visible history and claude's session id. */
  async clear(): Promise<void> {
    await this.closings.run(async () => {
      await this.stopProcess()
      this.turn = null
      this.lines.clear()
      this.messages.clear()
      this.deps.space.setClaudeSessionId(null)
    }, true)
    this.deps.onActivity()
  }

  /** A process being stopped takes nothing more: a message sent then waits for the stop to finish and goes to the next one. */
  private ensureRunning(): Promise<ClaudeProcess> {
    const { claude } = this
    if (claude !== null && !claude.stopped) return Promise.resolve(claude)
    this.starting ??= (async () => {
      await this.closings.beforeStart(claude?.exited ?? null)
      return this.spawn()
    })().finally(() => { this.starting = null })
    return this.starting
  }

  private async spawn(): Promise<ClaudeProcess> {
    const launch = await this.deps.launch()
    this.deps.space.ensure()
    // A new claude starts closed: it reads no earlier run's origin until a turn of its own opens it.
    this.deps.onTurnStarting?.('proactive')
    const stored = this.deps.space.claudeSessionId()
    const resume = stored !== null && UUID_RE.test(stored) ? stored : null
    const claude: ClaudeProcess = new ClaudeProcess({
      command: { bin: this.deps.claudeBin() ?? 'claude', flags: residentFlags(launch, resume) },
      cwd: this.deps.space.dir,
      env: { ...(await this.deps.env()), MCP_TOOL_TIMEOUT: String(TOOL_WAIT_MS) },
      spawn: this.deps.spawn,
      ...(this.deps.isolation !== undefined
        ? { isolate: { isolation: this.deps.isolation.isolation, owner: { kind: 'resident' as const, ref: this.deps.isolation.residentId } } }
        : {}),
    }, {
      scope: 'residents',
      onLines: (lines) => { for (const line of lines) this.consume(line) },
      onLimits: (limits) => { this.deps.onLimits?.(limits) },
      onExit: (exit) => { this.exited(claude, exit) },
    })
    this.claude = claude
    this.lastActive = Date.now()
    log.info('residents', 'started', { pid: claude.pid, resumed: resume !== null })
    return claude
  }

  private exited(claude: ClaudeProcess, exit: ClaudeExit): void {
    if (this.claude !== claude) return
    this.claude = null
    denyAsked(this.waiting)
    this.lines.gone(exit.stopped ? 'stopped' : (exit.cause ?? null) === null ? 'crashed' : 'killed')
    if (this.waiting.size > 0 || this.background.length > 0) { this.waiting.clear(); this.background = []; this.deps.onActivity() }
    if (exit.stopped) {
      // A start waiting on this exit owns the turn: the message that opened it goes to the next process.
      if (this.starting === null) { this.endTurn(null); this.lines.next() }
      return
    }
    const reason = exitReason(exit, exit.stderr)
    const cause = exit.cause ?? null
    log.warn('residents', 'exited', { reason: cause === null ? reason : `killed (${cause})` })
    this.endTurn(`${this.deps.name()} stopped unexpectedly: ${reason}`)
    this.lines.next()
    if (cause !== null) this.deps.onKilled?.(cause)
  }

  private consume(line: Line): void {
    if (typeof line.session_id === 'string' && UUID_RE.test(line.session_id) && (line.type === 'result' || (line.type === 'system' && line.subtype === 'init'))) {
      if (this.deps.space.claudeSessionId() !== line.session_id) this.deps.space.setClaudeSessionId(line.session_id)
    }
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
    if (line.type === 'assistant' && own) { this.openOwnTurn(); this.assistant(line); return }
    if (line.type === 'user' && own) for (const e of this.refused.results(line.message, Date.now())) this.deps.onToolError?.(e)
    const replayed = replayedTextsOf(line)
    if (replayed !== null) { this.takenIn(replayed); return }
    if (line.type !== 'result') return
    this.lines.origins.answered()
    this.endTurn(this.turn?.message.text === '' && typeof line.result === 'string' ? line.result : null)
    this.lines.next()
  }

  /** claude took these messages in. For a guarded resident one it had queued opens its turn here, so nothing of another class is written into it. */
  private takenIn(texts: readonly string[]): void {
    const ours = texts.map((text) => this.lines.replayed(text)).includes(true)
    if (ours && this.deps.guarded === true) this.openOwnTurn()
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

  private assistant(line: Line): void {
    const { message } = line
    const turn = this.turn
    if (turn !== null) turn.loginRefused = isLoginRefusal(line)
    if (turn === null || !isRecord(message) || !Array.isArray(message.content)) return
    for (const block of message.content) {
      if (!isRecord(block)) continue
      this.refused.used(block)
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
    this.refused.clear()
    if (this.emitTimer !== null) { clearTimeout(this.emitTimer); this.emitTimer = null }
    const text = turnEndText(turn.message.text, note)
    this.lastActive = Date.now()
    const quiet = quietTrigger(turn, text, note)
    if (text !== '') {
      const done = this.messages.answer(turn.message, text, quiet)
      // The person did not ask for this answer, so the badge says there is one, unless the resident said itself.
      if (turn.ownStartAttentionWrites === this.deps.space.attentionWrites) this.deps.space.setAttention(updateAttention(this.deps.space.attention(), done.id))
    }
    this.deps.onActivity()
    this.deps.onTurnEnded?.(turn.origin, text, quiet?.label ?? null, turn.loginRefused)
    this.lines.next()
  }
}
