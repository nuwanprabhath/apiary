/** One chat of Codex: a server of its own, one conversation on it, and one turn at a time. */
import { randomUUID } from 'node:crypto'
import {
  emptyChatState, type ChatDecision, type ChatElicitationAnswer, type ChatErrorCode, type ChatModel, type ChatPermissionMode, type ChatState,
  type EffortId,
} from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { foldChatEvent } from '@shared/chatFold'
import { errorMessage } from '@shared/errors'
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import type { SessionSource } from '../../sources/sessionSource'
import { JournalWriter, messagesInJournal } from '../journal/journalWriter'
import { hasRunHere } from '../journal/loadNote'
import type { EngineState, EngineStates, SessionJournal } from '../journal/types'
import { ChatStopError } from '../program/chatStop'
import { inTime } from '../program/patience'
import type { ChatEngine, ChatOptions, ChatSink, ProviderReport } from '../types'
import { CodexCards } from './cards'
import { CodexChoices } from './choices'
import { CodexUpdates } from './events'
import { bringIn } from './history'
import { noteMessage } from './items'
import { openKept, openNew, withoutManual, type OpenedThread } from './opening'
import { CODEX_SIGNED_OUT_TEXT, codexReadiness, codexTooOldText, signInFromAccount, type CodexSignIn } from './probe'
import { CodexError, type CodexRequestId } from './rpc'
import { greetCodex, startCodexServer, type CodexServer, type CodexServerDeps } from './server'
import { listModels } from './threads'
import { CodexTurns } from './turns'

export interface CodexChatDeps extends CodexServerDeps {
  journal: SessionJournal
  source: Pick<SessionSource, 'transcriptPathFor'>
  engine: EngineStates
  report: (seen: ProviderReport) => void
  now: () => number
  /** Conversations begun here with nothing said in them: Codex keeps none of those. */
  unsaid: Set<string>
}

export interface CodexEngineSpec {
  sessionId: SessionId
  /** Codex's own id for it; '' until it has given one. */
  threadId: string
  /** What Apiary calls the conversation Codex has given an id. */
  named: (threadId: string) => SessionId
  cwd: string
  options: ChatOptions
}

const START_LIMIT_MS = 60_000
export class CodexEngine implements ChatEngine {
  sessionId: SessionId
  private threadId: string
  private state: ChatState
  private server: CodexServer | null = null
  /** Rises when the server is replaced, so what the old one still says is dropped. */
  private generation = 0
  private stopping = false
  private updates: CodexUpdates | null = null
  private version: string | null = null
  private readonly cards: CodexCards
  private readonly journal: JournalWriter
  private readonly choices = new CodexChoices((patch) => { this.keep(patch) })
  private readonly turns: CodexTurns
  private ending: Promise<void> = Promise.resolve()

  constructor(private readonly deps: CodexChatDeps, private readonly spec: CodexEngineSpec, private readonly sink: ChatSink) {
    this.sessionId = spec.sessionId
    this.threadId = spec.threadId
    this.state = emptyChatState(spec.sessionId, 'codex')
    this.journal = new JournalWriter(deps.journal, () => this.sessionId)
    this.cards = new CodexCards({
      emit: (event) => { this.emit(event); this.turns.watchSilence() },
      changesOf: (turnId, itemId) => this.updates?.changesOf(turnId, itemId) ?? null,
      denied: (words) => { if (words !== null) this.turns.tell(words) },
      note: (text) => { this.note(text) },
    })
    this.turns = new CodexTurns({
      choices: this.choices, cards: this.cards,
      emit: (event) => { this.emit(event) },
      apply: (events) => { this.apply(events) },
      note: (text) => { this.note(text) },
      began: () => { this.deps.unsaid.delete(this.threadId); this.keep({ needsLoad: true }) },
      ended: () => { this.written() },
      signedOut: (error) => { this.signedOut(error) },
      manualRefused: this.manualRefused,
      stuck: () => { this.reopen() },
      now: () => this.deps.now(),
    })
  }

  get current(): ChatState { return this.state }
  get running(): boolean { return this.state.status !== 'exited' }
  get pid(): number | null { return null }

  private emit(event: NormalizedChatEvent): void {
    const next = foldChatEvent(this.state, event)
    if (next === this.state) return
    this.state = { ...next, seq: this.state.seq + 1 }
    this.sink.changed(this.state)
  }

  /** A line of Apiary's own: Codex has none of it, so the journal gets none either. */
  private note(text: string): void {
    this.emit({ type: 'message', message: noteMessage(text, `note-${randomUUID()}`, this.deps.now()) })
  }

  /** What was said, shown and kept. */
  private apply(events: readonly NormalizedChatEvent[]): void {
    for (const event of events) {
      this.emit(event)
      if (event.type === 'message' && !event.message.blocks.some((b) => b.type === 'recap')) this.journal.keep(event.message)
    }
  }

  private keep(patch: Partial<EngineState>): void {
    if (this.sessionId !== '') this.deps.engine.update(this.sessionId, patch)
  }

  /** Starts Codex and brings the chat to where it can take a message. Rejects, with the process ended, when it cannot. */
  async begin(kind: 'new' | 'load'): Promise<void> {
    const generation = this.generation
    try {
      await inTime(this.setUp(kind, generation), START_LIMIT_MS, `${PROVIDERS.codex.text.label} did not answer`)
    } catch (e) {
      if (generation === this.generation && !this.stopping) await this.fail(errorMessage(e), e instanceof ChatStopError ? e.code : null)
      throw e
    }
  }

  /** Throws once the server this start belongs to has been replaced or stopped. */
  private stillWanted(generation: number): void {
    if (generation !== this.generation || this.stopping) throw new Error('The chat was stopped')
  }

  private async setUp(kind: 'new' | 'load', generation: number): Promise<void> {
    const mine = (): boolean => generation === this.generation
    const server = startCodexServer(this.deps, this.spec.cwd, this.sessionId, {
      onNotification: (method, params) => { if (mine()) this.hear(method, params) },
      onRequest: (method, params, id) => (mine() ? this.asked(method, params, id) : Promise.reject(new Error('The chat was stopped'))),
      onClose: (reason) => { if (mine()) this.closed(reason) },
    })
    this.server = server
    this.version = await greetCodex(server.client)
    this.stillWanted(generation)
    this.deps.report({ version: this.version })
    const readiness = codexReadiness(this.version)
    if (readiness !== 'ready') {
      this.deps.report({ readiness })
      throw new Error(codexTooOldText(this.version))
    }
    if (await this.signIn(server) === 'signed-out') {
      this.deps.report({ readiness: 'signed-out' })
      throw new Error(CODEX_SIGNED_OUT_TEXT)
    }
    this.stillWanted(generation)
    if (kind === 'new') await this.startThread(server, generation, null)
    else await this.resume(server, generation)
    this.deps.report({ readiness: 'ready' })
    this.emit({ type: 'ready' })
    fireAndForget(this.learnModels(server, generation), 'chat')
    if (this.updates !== null) this.turns.open({ client: server.client, threadId: this.threadId, updates: this.updates, version: this.version })
  }

  /** Asked first: a conversation can be opened signed out, and only the first message would say so. */
  private signIn(server: CodexServer): Promise<CodexSignIn> {
    return server.client.request('account/read', { refreshToken: false }).then(signInFromAccount, (e: unknown) => {
      if (!(e instanceof CodexError)) throw e
      return 'unknown'
    })
  }

  private readonly manualRefused = (): void => { this.deps.report({ capabilities: withoutManual() }) }

  /** `after`: the session whose conversation Codex forgot, which this one goes on from. */
  private async startThread(server: CodexServer, generation: number, after: SessionId | null): Promise<void> {
    const { cwd, options } = this.spec
    const wanted = this.choices.opening(after === null ? null : this.deps.engine.of(after), options)
    const opened = await openNew(server.client, { cwd, ...wanted }, this.manualRefused)
    this.stillWanted(generation)
    const id = this.spec.named(opened.id)
    this.deps.unsaid.add(opened.id)
    this.sessionId = id
    this.state = { ...this.state, sessionId: id }
    await this.deps.journal.create({ sessionId: id, cwd, title: null, startedAtMs: this.deps.now() })
    this.opened(opened)
    this.keep({ needsLoad: false })
  }

  /** Opens the conversation and brings what was said in it into the journal. */
  private async resume(server: CodexServer, generation: number): Promise<void> {
    const id = this.sessionId
    const { cwd, options } = this.spec
    const stored = this.deps.engine.of(id)
    const ranHere = hasRunHere(this.deps.engine, id)
    await this.deps.journal.create({ sessionId: id, cwd, title: null, startedAtMs: this.deps.now() })
    await this.journal.written
    const hadText = (await messagesInJournal(this.deps.source.transcriptPathFor(cwd, id))).length > 0
    this.stillWanted(generation)
    try {
      this.opened(await openKept(server.client, this.threadId, { cwd, ...this.choices.opening(stored, options) }, this.manualRefused))
    } catch (e) {
      // Codex keeps none that nothing was said in: such a chat goes on in a new one.
      if (!(e instanceof ChatStopError) || hadText) throw e
      await this.startThread(server, generation, id)
      this.state = { ...this.state, previousSessionId: id, seq: this.state.seq + 1 }
      this.sink.moved(id, this.sessionId)
      this.sink.changed(this.state)
      return
    }
    this.stillWanted(generation)
    const note = await bringIn(server.client, this.deps, { sessionId: id, threadId: this.threadId, hadText, ranHere }, () => { this.stillWanted(generation) })
    if (note !== null) this.note(note)
  }

  private opened(thread: OpenedThread): void {
    this.threadId = thread.id
    this.updates = new CodexUpdates({ threadId: thread.id, now: () => this.deps.now() })
    this.choices.opened(thread)
    this.emit(this.choices.shown)
    if (thread.note !== null) this.note(thread.note)
  }

  private async learnModels(server: CodexServer, generation: number): Promise<void> {
    const models = await listModels(server.client).catch((e: unknown) => { log.warn('chat', 'Codex did not list its models', { error: errorMessage(e) }); return [] })
    if (generation !== this.generation || models.length === 0) return
    const offered = this.choices.offered(models)
    this.deps.report({ models: offered })
    this.emit({ type: 'options', models: offered })
  }

  private hear(method: string, params: unknown): void {
    if (method === 'serverRequest/resolved') this.cards.takenBack(params)
    if (this.updates !== null) this.turns.hear(this.updates, method, params)
  }

  private asked(method: string, params: unknown, id: CodexRequestId): Promise<unknown> {
    this.turns.heard()
    return this.cards.ask(method, params, id)
  }

  send(text: string): void {
    if (!this.running) throw new Error('This chat has stopped')
    this.turns.send(text)
  }

  interrupt(): void { this.turns.stop() }

  /** The journal has the whole turn once its writes are done, unless another turn has begun. */
  private written(): void {
    this.journal.flush()
    const id = this.sessionId
    fireAndForget(this.journal.written.then(() => { if (!this.turns.running) this.deps.engine.update(id, { needsLoad: false }) }), 'chat')
  }

  /** The chat ends with it: the server that is running has the old sign-in. */
  private signedOut(error: string): void {
    this.deps.report({ readiness: 'signed-out' })
    fireAndForget(this.fail(error), 'chat')
  }

  /** Codex did not do as it was told: its process is ended and the conversation opened in a new one. */
  private reopen(): void {
    this.generation += 1
    const old = this.server
    this.server = null
    this.turns.cut()
    fireAndForget(this.end(old).then(() => (this.stopping ? undefined : this.begin('load'))), 'chat')
  }

  /** Ends a process; `stop` waits for whichever is ending. */
  private end(server: CodexServer | null): Promise<void> {
    if (server !== null) this.ending = server.stop()
    return this.ending
  }

  respond(requestId: string, decision: ChatDecision): void { this.cards.respond(requestId, decision) }
  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void { this.cards.answerForm(requestId, answer) }

  setPermissionMode(mode: ChatPermissionMode): void { this.chosen(this.choices.pickMode(mode)) }
  setModel(model: ChatModel): void { this.chosen(this.choices.pickModel(model)) }
  setEffort(effort: EffortId): void { this.chosen(this.choices.pickEffort(effort)) }

  /** One made during a turn is shown once that is over: until then the other still holds. */
  private chosen(what: string): void {
    if (!this.turns.running) this.emit(this.choices.shown)
    else this.note(`${what} applies from your next message.`)
  }

  private closed(reason: Error): void {
    if (!this.stopping) fireAndForget(this.fail(reason.message, reason instanceof ChatStopError ? reason.code : null), 'chat')
  }

  /** The chat is over: what was said is written, what is open is closed. */
  private async fail(error: string | null, code: ChatErrorCode | null = null): Promise<void> {
    if (!this.running) return
    this.generation += 1
    this.turns.drop()
    this.journal.flush()
    const { server } = this
    this.server = null
    // Before `exited` is heard: whoever hears it asks `stop` when the process has gone.
    const ended = this.end(server)
    this.emit({ type: 'exited', error, code })
    await ended
  }

  async stop(): Promise<void> {
    this.stopping = true
    await this.fail(null)
    await this.ending
  }
}
