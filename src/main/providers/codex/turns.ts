/** The turns of one chat, one at a time: what is sent, what waits, how a turn is stopped and how it ends. */
import { randomUUID } from 'node:crypto'
import type { TurnEnd } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import { unreadable } from '../program/words'
import type { CodexCards } from './cards'
import type { CodexChoices } from './choices'
import type { CodexClient } from './client'
import { TurnClock } from './clock'
import type { CodexUpdates } from './events'
import { textMessage } from './items'
import { askLimits, limitLiftsAt } from './limits'
import { CodexError } from './rpc'
import { refusesManual, type CodexMode } from './settings'
import { steerParams, turnIdOf, turnParams } from './threads'
import { chatTurnEnd, type CodexTurnEnd } from './turnEnd'

/** A limit's end is worth waiting this long for; without it the turn ends with no time. */
const LIMITS_WAIT_MS = 10_000

/** An open conversation on a running server. */
export interface OpenLine {
  client: CodexClient
  threadId: string
  updates: CodexUpdates
  version: string | null
}

export interface CodexTurnsDeps {
  choices: CodexChoices
  cards: Pick<CodexCards, 'size' | 'cancel'>
  emit: (event: NormalizedChatEvent) => void
  /** Shows what was said, and keeps it. */
  apply: (events: readonly NormalizedChatEvent[]) => void
  note: (text: string) => void
  began: () => void
  /** The turn is closed, and everything it said has been applied. */
  ended: () => void
  signedOut: (error: string) => void
  manualRefused: () => void
  /** Codex does not answer or does not stop: it has to be started again. */
  stuck: () => void
  now: () => number
}

interface Turn {
  /** Null until Codex has said. */
  id: string | null
  /** `wanted`: Codex is told once it has said which turn it is. */
  stop: 'no' | 'wanted' | 'sent'
  /** Codex has ended it. */
  over: boolean
}

const failed = (error: string): TurnEnd => ({ reason: 'failed', error, resetsAtMs: null })

export class CodexTurns {
  private line: OpenLine | null = null
  private turn: Turn | null = null
  private waiting: { id: string; text: string }[] = []
  private readonly clock = new TurnClock()

  constructor(private readonly deps: CodexTurnsDeps) {}

  get running(): boolean { return this.turn !== null }

  /** Codex can take messages now, and gets the ones that waited. */
  open(line: OpenLine): void {
    this.line = line
    this.next()
  }

  /** The server is gone or going: nothing more is sent to it. */
  cut(): void {
    this.line = null
    this.clock.clear()
  }

  hear(updates: CodexUpdates, method: string, params: unknown): void {
    const { turn } = this
    this.heard()
    const { events, ended } = updates.hear(method, params)
    // The chat said so when the message was sent.
    this.deps.apply(turn === null ? events : events.filter((e) => e.type !== 'turn-started'))
    if (turn !== null) turn.id ??= updates.turnId
    if (ended !== null) fireAndForget(this.over(ended), 'chat')
    else if (turn?.stop === 'wanted') this.interruptTurn(turn)
    this.watchSilence()
  }

  heard(): void { this.deps.emit({ type: 'quiet', since: null }) }

  watchSilence(): void {
    const waits = this.turn !== null && this.line?.updates.toolRunning === false && this.deps.cards.size === 0
    const since = this.deps.now()
    this.clock.watch(waits ? () => { this.deps.emit({ type: 'quiet', since }) } : null)
  }

  send(text: string): void {
    if (this.line !== null && this.turn === null) this.begin(this.line, text)
    else this.enqueue(text, 'last')
  }

  private enqueue(text: string, place: 'first' | 'last'): void {
    const message = { id: randomUUID(), text, sentAt: this.deps.now() }
    if (place === 'first') this.waiting.unshift(message)
    else this.waiting.push(message)
    this.deps.emit({ type: 'queued', message })
    this.next()
  }

  /** The message that waits longest, once Codex can take one. */
  private next(): void {
    if (this.line === null || this.turn !== null) return
    const message = this.waiting.shift()
    if (message === undefined) return
    this.deps.emit({ type: 'taken', queuedId: message.id })
    this.begin(this.line, message.text)
  }

  private said(text: string): void {
    this.deps.apply(textMessage('text', text, randomUUID(), this.deps.now()).map((message) => ({ type: 'message', message: { ...message, role: 'user' } })))
  }

  private begin(line: OpenLine, text: string): void {
    const turn: Turn = { id: null, stop: 'no', over: false }
    this.turn = turn
    this.deps.emit({ type: 'turn-started', at: this.deps.now() })
    this.deps.began()
    this.said(text)
    this.watchSilence()
    const settings = this.deps.choices.turn
    fireAndForget(line.client.request('turn/start', turnParams(line.threadId, text, settings)).then(
      (answer) => {
        turn.id ??= turnIdOf(answer)
        if (turn.stop === 'wanted' && this.turn === turn) this.interruptTurn(turn)
      },
      (error: unknown) => { if (this.line === line && this.turn === turn && !turn.over) this.notTaken(error, settings.mode) },
    ), 'chat')
  }

  private notTaken(error: unknown, mode: CodexMode): void {
    if (!(error instanceof CodexError)) {
      // It never answered, so nobody knows whether it is at work.
      this.close(failed(errorMessage(error)))
      this.deps.stuck()
      return
    }
    if (refusesManual(mode, error)) {
      this.deps.manualRefused()
      this.close(failed('Codex no longer has “Manual”. Choose another mode, then send your message again.'))
    } else this.close(failed(`Codex did not take the message: ${error.message}`))
    this.next()
  }

  /** What the person said with a no. When the turn is over before Codex hears it, it is the next message. */
  tell(words: string): void {
    const { line, turn } = this
    if (line === null || turn === null) return
    const { id } = turn
    if (id === null || turn.stop !== 'no') { this.enqueue(words, 'first'); return }
    fireAndForget(line.client.request('turn/steer', steerParams(line.threadId, id, words)).then(
      () => { this.said(words) },
      () => { if (this.line === line) this.enqueue(words, 'first') },
    ), 'chat')
  }

  private async over(ended: CodexTurnEnd): Promise<void> {
    const { turn, line } = this
    if (turn !== null) turn.over = true
    if (ended.kind === 'signed-out') { this.deps.signedOut(ended.error); return }
    const liftsAtMs = line !== null && ended.kind === 'limit' && ended.lifts ? await this.limitEnds(line) : null
    if (this.line !== line) return
    if (line !== null && ended.kind === 'finished' && line.updates.unreadable) this.deps.note(unreadable(PROVIDERS.codex.text.label, line.version))
    this.close(chatTurnEnd(ended, liftsAtMs))
    this.next()
  }

  private async limitEnds({ client }: OpenLine): Promise<number | null> {
    try {
      return limitLiftsAt(await askLimits(client, LIMITS_WAIT_MS), this.deps.now())
    } catch (e) {
      log.info('chat', 'no time for the end of a limit', { error: errorMessage(e) })
      return null
    }
  }

  /** Ends the turn as `end`, with what it left unfinished shown. */
  private close(end: TurnEnd): void {
    if (this.line !== null) this.deps.apply(this.line.updates.flush())
    this.clock.clear()
    this.turn = null
    this.deps.cards.cancel()
    this.deps.emit({ type: 'turn-ended', at: this.deps.now(), ...end })
    this.deps.emit(this.deps.choices.shown)
    this.deps.ended()
  }

  /** The chat is over: what was being said is shown, and nothing more comes. */
  drop(): void {
    if (this.line !== null) this.deps.apply(this.line.updates.flush())
    this.cut()
    this.turn = null
    this.deps.cards.cancel()
  }

  stop(): void {
    const { turn } = this
    if (this.line === null) {
      for (const { id } of this.waiting) this.deps.emit({ type: 'taken', queuedId: id })
      this.waiting = []
      return
    }
    if (turn === null || turn.over || turn.stop !== 'no') return
    turn.stop = 'wanted'
    this.clock.stopping(() => {
      this.close({ reason: 'interrupted', error: null, resetsAtMs: null })
      this.deps.stuck()
    })
    // Before the turn is stopped: Codex closes what is open with it, and an answer after that is to nothing.
    this.deps.cards.cancel()
    this.interruptTurn(turn)
  }

  /** Once, as soon as Codex has said which turn it is. */
  private interruptTurn(turn: Turn): void {
    const { line } = this
    if (turn.id === null || turn.over || line === null) return
    turn.stop = 'sent'
    // A refusal means it ended by itself; if it did not, the clock still runs.
    fireAndForget(line.client.request('turn/interrupt', { threadId: line.threadId, turnId: turn.id })
      .then(() => {}, (e: unknown) => { log.info('chat', 'Codex had nothing to stop', { error: errorMessage(e) }) }), 'chat')
  }
}
