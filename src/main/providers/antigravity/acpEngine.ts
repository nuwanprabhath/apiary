/** One Antigravity chat: what its `agy acp` sends to `ChatState`, and the chat's actions to requests for it. */
import { randomUUID } from 'node:crypto'
import {
  emptyChatState, type ChatDecision, type ChatEffort, type ChatElicitationAnswer, type ChatModel,
  type ChatPermissionMode, type ChatState, type ChatStopReason,
} from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { foldChatEvent } from '@shared/chatFold'
import { CONVERSATION_GONE_TEXT } from '@shared/domain/provider'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { fireAndForget } from '../../log/fireAndForget'
import type { AcpClient } from '../acp/acpClient'
import type { AcpProcess } from '../acp/acpProcess'
import { AcpError } from '../acp/acpTypes'
import type { ChatEngine, ChatOptions, ChatSink } from '../types'
import { AcpUpdates, configEvents, errorEnd, stopReasonOf } from './acpEvents'
import { AgyCards } from './acpForms'
import { JournalWriter, messagesInJournal } from './acpJournal'
import { configure, sendSettings, useMode, type SettingsLink } from './acpSettings'
import { loadNote } from './loadNote'
import { initializeAgy, narrowed, Replay, startAgy, type AntigravityChatDeps } from './conversations'

/** How long a start may take before its process is ended. */
const START_LIMIT_MS = 30_000
/** An existing conversation is replayed whole before the start is done. */
const REPLAY_LIMIT_MS = 90_000
/** Silence that is worth saying, during a turn with nothing to wait on but agy. */
const QUIET_AFTER_MS = 20_000
/** How long Stop waits for agy to end the turn before ending its process. */
const STOP_LIMIT_MS = 5_000

const SIGNED_OUT = -32000
const UNKNOWN_SESSION = -32002
const SIGNED_OUT_TEXT = 'Antigravity is signed out. Run agy in a terminal to sign in, then try again.'
export interface EngineSpec {
  sessionId: SessionId
  cwd: string
  options: ChatOptions
}

interface Link { client: AcpClient; process: AcpProcess }

export class AntigravityEngine implements ChatEngine {
  sessionId: SessionId
  private state: ChatState
  private link: Link | null = null
  /** Rises when the process is replaced, so what the old one still says is dropped. */
  private generation = 0
  private ready = false
  private stopping = false
  private updates = this.freshUpdates()
  private replay: Replay | null = null
  private readonly cards: AgyCards
  private readonly journal: JournalWriter
  /** Sent before agy could take them. */
  private waiting: { id: string; text: string }[] = []
  private openPrompts = 0
  private denied = false
  private lastHeardMs = 0
  private quietTimer: NodeJS.Timeout | null = null
  private stopTimer: NodeJS.Timeout | null = null
  private wanted: ChatOptions
  private ending: Promise<void> = Promise.resolve()

  constructor(private readonly deps: AntigravityChatDeps, private readonly spec: EngineSpec, private readonly sink: ChatSink) {
    this.sessionId = spec.sessionId
    this.wanted = { ...spec.options }
    this.state = emptyChatState(spec.sessionId, 'antigravity')
    this.journal = new JournalWriter(deps.journal, () => this.sessionId)
    this.cards = new AgyCards({
      emit: (event) => { this.emit(event); this.watchSilence() },
      denied: () => { this.denied = true },
      note: (text) => { this.apply(this.updates.flush()); this.emit(this.noteOf({ type: 'text', text })) },
    })
  }

  get current(): ChatState { return this.state }
  get running(): boolean { return this.state.status !== 'exited' }
  get pid(): number | null { return null }

  private freshUpdates(): AcpUpdates {
    return new AcpUpdates({ replay: false, newId: randomUUID, now: () => this.deps.now() })
  }

  /** A line of Apiary's own in the chat; neither agy nor the journal has it. */
  private noteOf(block: TranscriptMessage['blocks'][number]): NormalizedChatEvent {
    return { type: 'message', message: { uuid: `note-${randomUUID()}`, role: 'assistant', timestampMs: this.deps.now(), isSidechain: false, blocks: [block] } }
  }

  private emit(event: NormalizedChatEvent): void {
    const next = foldChatEvent(this.state, event)
    if (next === this.state) return
    this.state = { ...next, seq: this.state.seq + 1 }
    this.sink.changed(this.state)
  }

  /** Events of the live conversation, its finished messages kept in the journal. */
  private apply(events: readonly NormalizedChatEvent[]): void {
    for (const event of events) {
      if (event.type === 'text-delta') this.denied = false
      this.emit(event)
      if (event.type === 'message') this.journal.keep(event.message)
    }
  }

  /** Starts `agy` and brings the chat to where it can take a prompt. Rejects, with the process ended, when it cannot. */
  async begin(kind: 'new' | 'load'): Promise<void> {
    const generation = this.generation
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error('Antigravity did not answer')) }, kind === 'new' ? START_LIMIT_MS : REPLAY_LIMIT_MS) })
    try {
      await Promise.race([this.setUp(kind, generation), late])
    } catch (e) {
      const signedOut = e instanceof AcpError && e.code === SIGNED_OUT
      if (signedOut) this.deps.report({ readiness: 'signed-out' })
      const message = signedOut ? SIGNED_OUT_TEXT : errorMessage(e)
      if (generation === this.generation && !this.stopping) await this.fail(message)
      throw new Error(message, { cause: e })
    } finally {
      clearTimeout(timer)
    }
  }

  /** Throws once the process this start belongs to has been replaced or stopped. */
  private stillWanted(generation: number): void {
    if (generation !== this.generation || this.stopping) throw new Error('The chat was stopped')
  }

  private async setUp(kind: 'new' | 'load', generation: number): Promise<void> {
    const link = startAgy(this.deps, this.spec.cwd, this.sessionId, {
      onNotification: (method, params) => { if (generation === this.generation) this.hear(method, params) },
      onRequest: (method, params) => this.asked(generation, method, params),
      onClose: (reason) => { if (generation === this.generation) this.closed(reason) },
    })
    this.link = link
    const initialized = await initializeAgy(link.client)
    this.stillWanted(generation)
    const agent = isRecord(initialized) && isRecord(initialized.agentInfo) ? initialized.agentInfo : {}
    this.deps.report({ capabilities: narrowed(initialized), version: typeof agent.version === 'string' ? agent.version : null })
    if (kind === 'new') await this.newSession(link, generation)
    else await this.loadSession(link, generation)
    this.deps.report({ readiness: 'ready' })
    const stored = kind === 'load' ? this.deps.engine.of(this.sessionId) : null
    await sendSettings(this.settingsLink(link), stored, this.wanted, () => { this.stillWanted(generation) })
    this.ready = true
    this.emit({ type: 'ready' })
    const waiting = this.waiting
    this.waiting = []
    for (const message of waiting) {
      this.emit({ type: 'taken', queuedId: message.id })
      this.prompt(message.text)
    }
  }

  private async newSession(link: Link, generation: number): Promise<void> {
    const made = await link.client.request('session/new', { cwd: this.spec.cwd, mcpServers: [] })
    this.stillWanted(generation)
    if (!isRecord(made) || typeof made.sessionId !== 'string') throw new Error('Antigravity made no conversation')
    const id = asSessionId(made.sessionId)
    this.sessionId = id
    this.state = { ...this.state, sessionId: id }
    await this.deps.journal.create({ sessionId: id, cwd: this.spec.cwd, title: null, startedAtMs: this.deps.now() })
    this.deps.engine.update(id, { needsLoad: false })
    for (const event of configEvents(made.configOptions)) this.said(event)
  }

  /** Loads the conversation and brings its text into the journal. */
  private async loadSession(link: Link, generation: number): Promise<void> {
    const id = this.sessionId
    // Every chat Apiary runs stores a mode.
    const ranHere = (this.deps.engine.of(id)?.permissionMode ?? null) !== null
    await this.deps.journal.create({ sessionId: id, cwd: this.spec.cwd, title: null, startedAtMs: this.deps.now() })
    await this.journal.written
    const known = await messagesInJournal(this.deps.journals.transcriptPathFor(this.spec.cwd, id))
    this.stillWanted(generation)
    const replay = new Replay()
    this.replay = replay
    try {
      const loaded = await link.client.request('session/load', { sessionId: id, cwd: this.spec.cwd, mcpServers: [] }, { timeoutMs: REPLAY_LIMIT_MS })
      this.stillWanted(generation)
      if (isRecord(loaded)) for (const event of configEvents(loaded.configOptions)) this.said(event)
    } catch (e) {
      if (!(e instanceof AcpError && e.code === UNKNOWN_SESSION)) throw e
      if (known.length > 0) throw new Error(CONVERSATION_GONE_TEXT, { cause: e })
      await this.startAfresh(link, generation)
      return
    } finally {
      this.replay = null
    }
    const outcome = await this.deps.journal.reconcile(id, replay.messages(), this.deps.now())
    this.deps.engine.update(id, { needsLoad: false })
    const note = loadNote(outcome, known.length > 0, ranHere)
    if (note !== null) this.emit(this.noteOf({ type: 'recap', text: note }))
  }

  /** agy forgot a conversation nothing was said in: the chat goes on in a new one. */
  private async startAfresh(link: Link, generation: number): Promise<void> {
    const from = this.sessionId
    await this.newSession(link, generation)
    this.state = { ...this.state, previousSessionId: from, seq: this.state.seq + 1 }
    this.sink.moved(from, this.sessionId)
    this.sink.changed(this.state)
  }

  private settingsLink(link: Link): SettingsLink {
    const { sessionId } = this
    return { client: link.client, sessionId, said: (event) => { this.said(event) }, keep: (patch) => { this.deps.engine.update(sessionId, patch) } }
  }

  /** An event that says something about the program as well as the chat. */
  private said(event: NormalizedChatEvent): void {
    if (event.type === 'options' && event.models !== undefined) this.deps.report({ models: event.models })
    this.emit(event)
  }

  private hear(method: string, params: unknown): void {
    if (method !== 'session/update' || !isRecord(params)) return
    this.heard()
    if (this.replay !== null) {
      for (const event of this.replay.update(params.update)) this.said(event)
      this.keepTitle(this.replay.title())
    } else {
      for (const event of this.updates.update(params.update)) {
        if (event.type === 'options') this.said(event)
        else this.apply([event])
      }
      this.keepTitle(this.updates.takeTitle())
    }
    this.watchSilence()
  }

  private keepTitle(title: string | null): void {
    if (title !== null) fireAndForget(this.deps.journal.setTitle(this.sessionId, title), 'chat')
  }

  private asked(generation: number, method: string, params: unknown): Promise<unknown> {
    if (generation !== this.generation) return Promise.reject(new Error('The chat was stopped'))
    this.heard()
    this.apply(this.updates.flush())
    return this.cards.ask(method, params)
  }

  private heard(): void {
    this.lastHeardMs = this.deps.now()
    this.emit({ type: 'quiet', since: null })
  }

  private watchSilence(): void {
    if (this.quietTimer !== null) clearTimeout(this.quietTimer)
    this.quietTimer = null
    if (this.openPrompts === 0 || this.updates.toolRunning || this.cards.size > 0) return
    this.quietTimer = setTimeout(() => { this.emit({ type: 'quiet', since: this.lastHeardMs }) }, QUIET_AFTER_MS)
  }

  send(text: string): void {
    if (!this.running) throw new Error('This chat has stopped')
    if (this.ready) { this.prompt(text); return }
    const message = { id: randomUUID(), text, sentAt: this.deps.now() }
    this.waiting.push(message)
    this.emit({ type: 'queued', message })
  }

  /** A message sent mid-turn joins it: the turn ends when the last open prompt settles. */
  private prompt(text: string): void {
    const link = this.link
    if (link === null) return
    if (this.openPrompts === 0) {
      this.denied = false
      this.emit({ type: 'turn-started', at: this.deps.now() })
      this.deps.engine.update(this.sessionId, { needsLoad: true })
    } else this.apply(this.updates.flush())
    const blocks: TranscriptMessage['blocks'] = [{ type: 'text', text }]
    this.apply([{ type: 'message', message: { uuid: randomUUID(), role: 'user', timestampMs: this.deps.now(), isSidechain: false, blocks } }])
    this.openPrompts += 1
    this.lastHeardMs = this.deps.now()
    this.watchSilence()
    const generation = this.generation
    const prompt = link.client.request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text }] }, { timeoutMs: null })
    fireAndForget(prompt.then(
      (result) => { this.settled(generation, () => ({ reason: stopReasonOf(result, this.denied), error: null })) },
      async (error: unknown) => {
        if (error instanceof AcpError && error.code === SIGNED_OUT && generation === this.generation) {
          this.deps.report({ readiness: 'signed-out' })
          await this.fail(SIGNED_OUT_TEXT)
        } else this.settled(generation, () => errorEnd(error))
      },
    ), 'chat')
  }

  private settled(generation: number, outcome: () => { reason: ChatStopReason; error: string | null }): void {
    if (generation !== this.generation || !this.running || this.openPrompts === 0) return
    this.openPrompts -= 1
    if (this.openPrompts > 0) return
    const { reason, error } = outcome()
    this.endTurn(reason, error)
    this.markComplete()
  }

  /** The journal has the whole turn once its writes are done, unless another turn has begun. */
  private markComplete(): void {
    const id = this.sessionId
    fireAndForget(this.journal.written.then(() => { if (this.openPrompts === 0) this.deps.engine.update(id, { needsLoad: false }) }), 'chat')
  }

  /** Writes what the turn left unfinished, and closes it. */
  private endTurn(reason: ChatStopReason, error: string | null): void {
    this.apply(this.updates.flush())
    this.journal.flush()
    this.clearTimers()
    this.openPrompts = 0
    this.cards.cancel()
    this.emit({ type: 'turn-ended', at: this.deps.now(), reason, error })
    this.updates = this.freshUpdates()
  }

  private clearTimers(): void {
    if (this.quietTimer !== null) clearTimeout(this.quietTimer)
    if (this.stopTimer !== null) clearTimeout(this.stopTimer)
    this.quietTimer = null
    this.stopTimer = null
  }

  interrupt(): void {
    if (!this.ready) {
      for (const message of this.waiting) this.emit({ type: 'taken', queuedId: message.id })
      this.waiting = []
      return
    }
    if (this.openPrompts === 0 || this.link === null) return
    this.cards.cancel()
    this.link.client.notify('session/cancel', { sessionId: this.sessionId })
    this.stopTimer ??= setTimeout(() => { this.reopen() }, STOP_LIMIT_MS)
  }

  /** agy did not end the turn: its process is ended and the conversation opened in a new one. */
  private reopen(): void {
    this.generation += 1
    const old = this.link
    this.link = null
    this.ready = false
    this.endTurn('interrupted', null)
    fireAndForget(this.end(old).then(() => (this.stopping ? undefined : this.begin('load'))), 'chat')
  }

  /** Ends a process; `stop` waits for whichever is ending. */
  private end(link: Link | null): Promise<void> {
    if (link !== null) this.ending = link.process.stop()
    return this.ending
  }

  respond(requestId: string, decision: ChatDecision): void {
    this.cards.respond(requestId, decision)
  }

  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void {
    this.cards.answerForm(requestId, answer)
  }

  setPermissionMode(mode: ChatPermissionMode): void {
    this.wanted = { ...this.wanted, permissionMode: mode }
    this.change({ permissionMode: mode }, (link) => useMode(link, mode))
  }

  setModel(model: ChatModel): void {
    this.wanted = { ...this.wanted, model }
    this.change({ model }, (link) => configure(link, 'model', model))
  }

  setEffort(effort: ChatEffort): void {
    this.wanted = { ...this.wanted, effort }
    this.change({ effort }, (link) => configure(link, 'thought_level', effort))
  }

  /** Kept at once, so a chat still starting sends it with the rest. */
  private change(patch: { model?: string; effort?: string; permissionMode?: string }, send: (link: SettingsLink) => Promise<void>): void {
    if (this.sessionId !== '') this.deps.engine.update(this.sessionId, patch)
    if (this.ready && this.link !== null) fireAndForget(send(this.settingsLink(this.link)), 'chat')
  }

  /** agy has no send-now, background tasks or MCP card; its capabilities hide them. */
  sendNow(_queuedId: string): void {}
  stopTask(_taskId: string): Promise<void> { return Promise.resolve() }
  mcp(_request: McpRequest): Promise<McpAnswer> { return Promise.resolve({ servers: [], signIn: null }) }

  private closed(reason: string): void {
    if (!this.stopping) fireAndForget(this.fail(reason), 'chat')
  }

  /** The chat is over: what was said is written, what is open is closed. */
  private async fail(error: string | null): Promise<void> {
    if (!this.running) return
    this.generation += 1
    this.apply(this.updates.flush())
    this.journal.flush()
    this.clearTimers()
    this.openPrompts = 0
    this.ready = false
    this.cards.cancel()
    const link = this.link
    this.link = null
    // Before `exited` is heard: whoever hears it asks `stop` when the process has gone.
    const ended = this.end(link)
    this.emit({ type: 'exited', error })
    await ended
  }

  async stop(): Promise<void> {
    this.stopping = true
    await this.fail(null)
    await this.ending
  }
}
