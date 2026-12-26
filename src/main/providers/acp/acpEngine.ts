/** One chat of an ACP agent: what its program sends to `ChatState`, and the chat's actions to requests for it. */
import { randomUUID } from 'node:crypto'
import {
  emptyChatState, isChatPermissionMode, type ChatDecision, type ChatElicitationAnswer, type ChatErrorCode, type ChatModel,
  type ChatPermissionMode, type ChatState, type EffortId, type TurnEnd,
} from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { SessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { foldChatEvent } from '@shared/chatFold'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { fireAndForget } from '../../log/fireAndForget'
import type { ChatEngine, ChatOptions, ChatSink } from '../types'
import { AcpCards } from './acpCards'
import { greeted, type AcpChatDeps, type Replay } from './acpConversations'
import { JournalWriter } from '../journal/journalWriter'
import { forkConversation, loadConversation, makeConversation, resumeConversation, type Opening } from './acpLoad'
import { startsAfterTurn } from './modeMidTurn'
import { configure, modeIdOf, sendSettings, useMode, type SettingsLink } from './acpSettings'
import { inTime, SilenceWatch } from '../program/patience'
import type { ProgramChatSpec } from '../program/programChat'
import { CHAT_STOPPED, didNotAnswer } from '../program/words'
import { AcpRun, type AcpLink } from './acpRun'
import { AcpError } from './acpTypes'
import { ChatStopError } from '../program/chatStop'
import type { AcpDialect, AcpReader } from './dialect'

const SIGNED_OUT = -32000
const STOPPED_BY_PERSON: TurnEnd = { reason: 'interrupted', error: null, resetsAtMs: null }

const MODE_WAITS_TEXT = 'The new permission mode starts when this turn has ended.'

const stopCodeOf = (error: unknown): ChatErrorCode | null => (error instanceof ChatStopError ? error.code : null)

type Beginning = 'new' | 'load' | 'resume'

export class AcpEngine implements ChatEngine {
  sessionId: SessionId
  private nativeId: string
  private state: ChatState
  private readonly run: AcpRun
  private ready = false
  private updates: AcpReader
  private replay: Replay | null = null
  private version: string | null = null
  private readonly cards: AcpCards
  private readonly journal: JournalWriter
  /** Sent, and not yet the agent's to take. */
  private waiting: { id: string; text: string }[] = []
  private openPrompts = 0
  /** The mode the turn under way began in. */
  private turnMode: ChatPermissionMode = 'manual'
  private denied = false
  private readonly silence: SilenceWatch
  private stopTimer: NodeJS.Timeout | null = null
  private wanted: ChatOptions

  constructor(
    private readonly dialect: AcpDialect, private readonly deps: AcpChatDeps, private readonly spec: ProgramChatSpec, private readonly sink: ChatSink,
  ) {
    this.sessionId = spec.sessionId
    this.nativeId = spec.nativeId
    this.updates = this.freshUpdates()
    this.wanted = { ...spec.options }
    this.state = emptyChatState(spec.sessionId, dialect.id)
    this.silence = new SilenceWatch(dialect.limits.quietMs, () => deps.now())
    this.run = new AcpRun(dialect, deps, spec.cwd, {
      onNotification: (method, params) => { this.hear(method, params) },
      onRequest: (method, params) => this.asked(method, params),
      onClose: (reason) => { this.closed(reason) },
    })
    this.journal = new JournalWriter(deps.journal, () => this.sessionId)
    this.cards = new AcpCards({
      dialect,
      emit: (event) => { this.emit(event); this.watchSilence() },
      denied: () => { this.denied = true },
      note: (text) => { this.apply(this.updates.flush()); this.tell([text]) },
    })
  }

  get current(): ChatState { return this.state }
  get running(): boolean { return this.state.status !== 'exited' }
  get pid(): number | null { return null }

  private freshUpdates(): AcpReader {
    return this.dialect.reader({ replay: false, nativeId: () => this.nativeId, newId: randomUUID, now: () => this.deps.now() })
  }

  /** A line of Apiary's own in the chat; neither the agent nor the journal has it. */
  private note(type: 'text' | 'recap', text: string): void {
    this.emit({ type: 'message', message: { uuid: `note-${randomUUID()}`, role: 'assistant', timestampMs: this.deps.now(), isSidechain: false, blocks: [{ type, text }] } })
  }

  private tell(notes: readonly string[]): void {
    for (const text of notes) this.note('text', text)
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

  /** Starts the program and brings the chat to where it can take a prompt. Rejects, with the process ended, when it cannot. */
  async begin(kind: Beginning): Promise<void> {
    const { limits, signedOutText, signIn, id } = this.dialect
    const { generation } = this.run
    try {
      await inTime(this.setUp(kind, generation), kind === 'load' || this.spec.forkOf !== null ? limits.replayMs : limits.startMs, didNotAnswer(id))
    } catch (e) {
      const signedOut = e instanceof AcpError && e.code === SIGNED_OUT
      if (signedOut && signIn === 'program') this.deps.report({ readiness: 'signed-out' })
      const message = signedOut ? signedOutText : errorMessage(e)
      if (this.run.isNow(generation) && !this.run.closing) await this.fail(message, stopCodeOf(e))
      throw new Error(message, { cause: e })
    }
  }

  private async setUp(kind: Beginning, generation: number): Promise<void> {
    const link = await this.run.start(generation, this.sessionId, this.mode)
    this.version = await greeted(this.dialect, link.client, this.deps.report)
    this.run.stillWanted(generation)
    const { forkOf } = this.spec
    if (kind === 'new') await this.newSession(link, generation, forkOf)
    // A fork is loaded for what was said before it.
    if (kind !== 'new' || forkOf !== null) await this.openSession(kind === 'resume' ? kind : 'load', link, generation)
    this.deps.report({ readiness: 'ready' })
    const stored = kind === 'new' ? null : this.deps.engine.of(this.sessionId)
    const mode = this.dialect.modeChange === 'restart' ? this.run.mode : this.mode
    await sendSettings(this.settingsLink(link), { stored, wanted: this.wanted, mode }, this.state.models, () => { this.run.stillWanted(generation) })
    this.ready = true
    this.emit({ type: 'ready' })
    this.goOn()
  }

  /** The permission mode the person has chosen, whether or not the agent is in it yet. */
  private get mode(): ChatPermissionMode {
    const stored = this.sessionId === '' ? null : this.deps.engine.of(this.sessionId)?.permissionMode
    const mode = stored ?? this.wanted.permissionMode ?? 'manual'
    return isChatPermissionMode(mode) ? mode : 'manual'
  }

  /** The agent has to be started again to be in the mode that was chosen. */
  private get modeDue(): boolean {
    return this.dialect.modeChange === 'restart' && this.mode !== this.run.mode
  }

  private get mayPrompt(): boolean {
    return this.ready && !this.modeDue && (this.openPrompts === 0 || this.dialect.midTurn === 'join')
  }

  /** Sends what waits. First a mode that is due gets its process, once no turn and no card is open; nothing more goes out in the old one. */
  private goOn(): void {
    if (!this.ready) return
    if (this.modeDue) {
      if (this.openPrompts === 0 && this.cards.size === 0) this.startAgain(this.unlink(), 'resume')
      return
    }
    while (this.mayPrompt) {
      const message = this.waiting.shift()
      if (message === undefined) return
      this.emit({ type: 'taken', queuedId: message.id })
      this.prompt(message.text)
    }
  }

  private async newSession(link: AcpLink, generation: number, forkOf: string | null = null): Promise<void> {
    const { dialect, spec: { cwd } } = this
    const made = forkOf === null ? await makeConversation(dialect, link.client, cwd) : await forkConversation(dialect, link.client, cwd, forkOf)
    this.run.stillWanted(generation)
    const id = this.spec.named(made.nativeId)
    this.nativeId = made.nativeId
    this.sessionId = id
    this.state = { ...this.state, sessionId: id }
    await this.deps.journal.create({ sessionId: id, cwd: this.spec.cwd, title: null, startedAtMs: this.deps.now() })
    this.deps.engine.update(id, { needsLoad: false })
    for (const event of made.config) this.said(event)
    if (made.note !== null) this.note('text', made.note)
  }

  private async openSession(kind: 'load' | 'resume', link: AcpLink, generation: number): Promise<void> {
    const at: Opening = {
      dialect: this.dialect, deps: this.deps, client: link.client, cwd: this.spec.cwd, sessionId: this.sessionId, nativeId: this.nativeId, writer: this.journal,
      stillWanted: () => { this.run.stillWanted(generation) },
      said: (event) => { this.said(event) },
      hearing: (replay) => { this.replay = replay },
    }
    if (kind === 'resume' && await resumeConversation(at)) {
      this.run.stillWanted(generation)
      return
    }
    const loaded = await loadConversation(at)
    if (loaded === 'forgotten') await this.startAfresh(link, generation)
    else if (loaded.note !== null) this.note('recap', loaded.note)
  }

  /** The agent forgot a conversation nothing was said in: the chat goes on in a new one. */
  private async startAfresh(link: AcpLink, generation: number): Promise<void> {
    const from = this.sessionId
    await this.newSession(link, generation)
    this.state = { ...this.state, previousSessionId: from, seq: this.state.seq + 1 }
    this.sink.moved(from, this.sessionId)
    this.sink.changed(this.state)
  }

  private settingsLink(link: AcpLink): SettingsLink {
    const { sessionId, nativeId } = this
    return { dialect: this.dialect, client: link.client, nativeId, said: (event) => { this.said(event) }, keep: (patch) => { this.deps.engine.update(sessionId, patch) } }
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
      for (const event of this.replay.hear(params)) this.said(event)
      this.keepTitle(this.replay.title())
      this.tell(this.replay.notes())
    } else {
      for (const event of this.updates.hear(params)) {
        if (event.type === 'options') this.said(event)
        else this.apply([event])
      }
      this.keepTitle(this.updates.takeTitle())
      this.tell(this.updates.takeNotes())
      if (this.openPrompts > 0) this.emit({ type: 'retrying', retry: this.updates.retry })
    }
    this.watchSilence()
  }

  private keepTitle(title: string | null): void {
    if (title !== null) fireAndForget(this.deps.journal.setTitle(this.sessionId, title), 'chat')
  }

  private asked(method: string, params: unknown): Promise<unknown> {
    this.heard()
    this.apply(this.updates.flush())
    return this.cards.ask(method, params)
  }

  private heard(): void {
    this.silence.heard()
    this.emit({ type: 'quiet', since: null })
  }

  private watchSilence(): void {
    this.silence.stop()
    if (this.openPrompts === 0 || this.updates.toolRunning || this.cards.size > 0) return
    this.silence.watch(this.updates.retry?.nextAtMs ?? null, (since) => {
      // Once a turn has failed, an agent may answer none of its several prompts.
      const failed = this.openPrompts > 1 ? this.updates.failure() : null
      if (failed !== null) this.reopen(failed)
      else this.emit({ type: 'quiet', since })
    })
  }

  send(text: string): void {
    if (!this.running) throw new Error(CHAT_STOPPED)
    if (this.mayPrompt) { this.prompt(text); return }
    const message = { id: randomUUID(), text, sentAt: this.deps.now() }
    this.waiting.push(message)
    this.emit({ type: 'queued', message })
  }

  /** A message sent mid-turn joins it: the turn ends when the last open prompt settles. */
  private prompt(text: string): void {
    const { link, generation } = this.run
    if (link === null) return
    this.apply(this.updates.flush())
    if (this.openPrompts === 0) {
      this.denied = false
      this.turnMode = this.mode
      this.emit({ type: 'turn-started', at: this.deps.now() })
      this.deps.engine.update(this.sessionId, { needsLoad: true })
    }
    const blocks: TranscriptMessage['blocks'] = [{ type: 'text', text }]
    this.apply([{ type: 'message', message: { uuid: randomUUID(), role: 'user', timestampMs: this.deps.now(), isSidechain: false, blocks } }])
    this.openPrompts += 1
    this.silence.heard()
    this.watchSilence()
    const prompt = link.client.request('session/prompt', { sessionId: this.nativeId, prompt: [{ type: 'text', text }] }, { timeoutMs: null })
    fireAndForget(prompt.then(
      (result) => { this.settled(generation, () => this.endOf(result)) },
      async (error: unknown) => {
        if (this.dialect.signIn === 'program' && error instanceof AcpError && error.code === SIGNED_OUT && this.run.isNow(generation)) {
          this.deps.report({ readiness: 'signed-out' })
          await this.fail(this.dialect.signedOutText)
        } else this.settled(generation, () => this.dialect.errorEnd(error, this.deps.now()))
      },
    ), 'chat')
  }

  private endOf(result: unknown): TurnEnd {
    const { end, note } = this.updates.endOf(result, { denied: this.denied, version: this.version })
    if (note !== null) this.note('recap', note)
    return end
  }

  private settled(generation: number, outcome: () => TurnEnd): void {
    if (!this.run.isNow(generation) || !this.running || this.openPrompts === 0) return
    this.openPrompts -= 1
    if (this.openPrompts > 0) return
    this.endTurn(outcome(), true)
    this.markComplete()
    this.goOn()
  }

  /** The journal has the whole turn once its writes are done, unless another turn has begun. */
  private markComplete(): void {
    const id = this.sessionId
    fireAndForget(this.journal.written.then(() => { if (this.openPrompts === 0) this.deps.engine.update(id, { needsLoad: false }) }), 'chat')
  }

  /** Writes what the turn left unfinished, and closes it. `goesOn`: the process does, and with it the work a card may be for. */
  private endTurn(end: TurnEnd, goesOn: boolean): void {
    this.apply(this.updates.flush())
    this.tell(this.updates.takeNotes())
    this.journal.flush()
    this.clearTimers()
    this.openPrompts = 0
    this.cards.allowReads(false)
    this.cards.cancel(goesOn)
    this.emit({ type: 'turn-ended', at: this.deps.now(), stillOpen: this.cards.ids, ...end })
    this.updates = this.freshUpdates()
  }

  private clearTimers(): void {
    this.silence.stop()
    if (this.stopTimer !== null) clearTimeout(this.stopTimer)
    this.stopTimer = null
  }

  interrupt(): void {
    if (!this.ready) {
      for (const message of this.waiting) this.emit({ type: 'taken', queuedId: message.id })
      this.waiting = []
      return
    }
    if (this.openPrompts === 0 || this.run.link === null) return
    this.cards.cancel()
    this.run.link.client.notify('session/cancel', { sessionId: this.nativeId })
    this.stopTimer ??= setTimeout(() => { this.reopen(STOPPED_BY_PERSON) }, this.dialect.limits.stopMs)
  }

  /** The agent did not end the turn: its process is ended and the conversation opened in a new one. */
  private reopen(end: TurnEnd): void {
    const old = this.unlink()
    this.endTurn(end, false)
    this.startAgain(old, 'load')
  }

  private unlink(): AcpLink | null {
    this.ready = false
    return this.run.unlink()
  }

  private startAgain(old: AcpLink | null, kind: Beginning): void {
    fireAndForget(this.run.end(old).then(() => (this.run.closing ? undefined : this.begin(kind))), 'chat')
  }

  respond(requestId: string, decision: ChatDecision): void {
    this.cards.respond(requestId, decision)
    this.goOn()
  }

  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void {
    this.cards.answerForm(requestId, answer)
    this.goOn()
  }

  setPermissionMode(mode: ChatPermissionMode): void {
    const { modeChange } = this.dialect
    if (modeChange === 'restart') modeIdOf(this.dialect, mode)
    this.cards.allowReads(false)
    this.wanted = { ...this.wanted, permissionMode: mode }
    this.change({ permissionMode: mode }, (link) => (modeChange === 'restart' ? null : this.switchMode(link, mode)))
    if (this.modeDue && this.openPrompts > 0) this.tell([MODE_WAITS_TEXT])
    this.goOn()
  }

  private async switchMode(link: SettingsLink, mode: ChatPermissionMode): Promise<void> {
    // Replaced when the turn ends.
    const turn = this.updates
    await useMode(link, mode)
    const goesOn = turn === this.updates && this.openPrompts > 0 && mode === this.mode
    if (this.dialect.modeChange !== 'next-turn' || !goesOn || mode === this.turnMode) return
    this.cards.allowReads(mode === 'auto')
    this.tell([startsAfterTurn(mode)])
  }

  setModel(model: ChatModel): void {
    this.wanted = { ...this.wanted, model }
    this.change({ model }, (link) => configure(link, 'model', model))
  }

  setEffort(effort: EffortId): void {
    this.wanted = { ...this.wanted, effort }
    this.change({ effort }, (link) => configure(link, 'effort', effort))
  }

  /** Kept at once, so a chat still starting sends it with the rest. */
  private change(patch: { model?: string; effort?: string; permissionMode?: string }, send: (link: SettingsLink) => Promise<void> | null): void {
    if (this.sessionId !== '') this.deps.engine.update(this.sessionId, patch)
    const sent = this.ready && this.run.link !== null ? send(this.settingsLink(this.run.link)) : null
    if (sent !== null) fireAndForget(sent, 'chat')
  }

  private closed(reason: Error): void {
    if (!this.run.closing) fireAndForget(this.fail(reason.message, stopCodeOf(reason)), 'chat')
  }

  /** The chat is over: what was said is written, what is open is closed. */
  private async fail(error: string | null, code: ChatErrorCode | null = null): Promise<void> {
    if (!this.running) return
    this.apply(this.updates.flush())
    this.journal.flush()
    this.clearTimers()
    this.openPrompts = 0
    const link = this.unlink()
    this.cards.cancel()
    // Before `exited` is heard: whoever hears it asks `stop` when the process has gone.
    const ended = this.run.end(link)
    this.emit({ type: 'exited', error, code })
    await ended
  }

  async stop(): Promise<void> {
    this.run.closing = true
    await this.fail(null)
    await this.run.gone()
  }
}
