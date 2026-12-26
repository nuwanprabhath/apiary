import { randomBytes } from 'node:crypto'
import { sentByRegent, type ChatState, type SendResult } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { RegentMessage } from '@shared/domain/regentMessages'
import type { TranscriptPage } from '@shared/domain/transcript'
import { errorMessage } from '@shared/errors'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { fenceLine, titleShown } from '@shared/text'
import { agentTime, DAY_MS } from '@shared/time'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { MESSAGE_KEPT, notReceivedLabel, notReceivedNote } from './notReceived'
import type { RegentRecordStore, SentMessage } from './regentRecordStore'
import { takenIn } from './takenIn'

const KEPT_MESSAGES = 200
const KEEP_DAYS = 30
const SHOWN_NEWEST = 20
const WHY_MAX = 160
/** How long a message that was never received stays in `list_tasks`. */
const LISTED_MS = DAY_MS
/** How often the terminals holding a message are looked at; a chat says by itself. */
const TERMINAL_LOOK_MS = 10_000

export interface SentMessagesDeps {
  store: RegentRecordStore
  chat: {
    onState(listener: (state: ChatState) => void): () => void
    state(sessionId: SessionId): ChatState | null
    terminalsOf(sessionId: SessionId): string[]
    terminalBusy(sessionId: SessionId): Promise<{ busy: boolean }>
  }
  /** The newest page of the session's transcript; rejects when there is none. */
  transcript: (sessionId: string) => Promise<Pick<TranscriptPage, 'messages'>>
  titleOf: (sessionId: string) => string | null
  /** Whether the helpers may read the session: none of a withheld one reaches Regent. The person still sees it. */
  mayRead: (sessionId: string) => boolean
  /** A message was added or changed. */
  changed: () => void
  now?: () => number
  every?: (fn: () => void, ms: number) => () => void
}

/** Hands Regent a note; false when it could not go. */
export type TellRegent = (label: string, text: string) => boolean

/** A message of this run whose outcome is still open: in a chat's queue under `queuedId`, or pasted into a terminal. */
type Open = { via: 'chat'; queuedId: string | null } | { via: 'terminal' }

const everyReal = (fn: () => void, ms: number): (() => void) => {
  const timer = setInterval(fn, ms)
  timer.unref()
  return () => { clearInterval(timer) }
}

/**
 * What became of each message Regent sent into a session. A chat says so itself: a message leaves
 * its queue when claude replays it, and the turn ends after. A terminal is looked at while it holds
 * one: the prompt appears in its transcript, then its claude goes idle. Regent is told once of a
 * message its claude never took in; nothing is ever sent again from here.
 */
export class SentMessages {
  private readonly open = new Map<string, Open>()
  /** What an earlier run left unread; `start` settles them. */
  private left: string[]
  private readonly now: () => number
  private readonly unsubscribe: () => void
  private tell: TellRegent | null = null
  private stopLooking: (() => void) | null = null
  private looking = false

  constructor(private readonly deps: SentMessagesDeps) {
    this.now = deps.now ?? Date.now
    this.left = this.all().filter((m) => m.state === 'sent').map((m) => m.id)
    this.unsubscribe = deps.chat.onState((state) => { this.heard(state) })
  }

  /** Settles what the last run left, tells Regent what was never received, and from then on tells it live. Returns how to stop. */
  start(tell: TellRegent): () => void {
    this.tell = tell
    fireAndForget(this.settleLeft().then(() => { this.tellLost() }), 'driving')
    return () => {
      this.tell = null
      this.unsubscribe()
      this.stopLooking?.()
      this.stopLooking = null
    }
  }

  /** The driver sent this, or could not (`failed`). `text` is Regent's own, without the label. */
  record(sessionId: SessionId, text: string, how: SendResult | { failed: string }): void {
    const chat = this.deps.chat.state(sessionId)
    const why = notSent(how, chat !== null && chat.status !== 'exited')
    const base = { id: randomBytes(4).toString('hex'), sessionId, at: this.now(), text: text.slice(0, MESSAGE_KEPT), told: false }
    if (why !== null) { this.add({ ...base, how: 'none', state: 'refused', why: why.slice(0, WHY_MAX) }); return }
    this.add({ ...base, how: typeof how === 'string' ? how : 'blocked', state: 'sent', why: null })
    if (how === 'typed') {
      this.open.set(base.id, { via: 'terminal' })
      this.stopLooking ??= (this.deps.every ?? everyReal)(() => { fireAndForget(this.look(), 'driving') }, TERMINAL_LOOK_MS)
      return
    }
    const entry = chat?.queued.filter((q) => q.text === sentByRegent(text)).at(-1)
    this.open.set(base.id, { via: 'chat', queuedId: entry?.id ?? null })
    // It may have moved on between the send and now.
    if (chat !== null) this.heard(chat)
  }

  /** The session's messages its claude ended without taking in, that Regent has not been told of: for the caller's own note, then `told`. */
  lostIn(sessionId: SessionId): SentMessage[] {
    const state = this.deps.chat.state(sessionId)
    // The event the caller answers can come before this class hears the same state.
    if (state?.status === 'exited') this.heard(state)
    return this.untold().filter((m) => m.sessionId === sessionId)
  }

  told(messages: readonly SentMessage[]): void {
    const ids = new Set(messages.map((m) => m.id))
    if (ids.size > 0) this.save(this.all().map((m) => (ids.has(m.id) ? { ...m, told: true } : m)))
  }

  /** The newest, for the Activity tab. */
  shown(): RegentMessage[] {
    return this.all().slice(-SHOWN_NEWEST).reverse().map((m) => ({
      id: m.id, sessionId: m.sessionId, title: this.deps.titleOf(m.sessionId), at: m.at, state: m.state, why: m.why,
      line: m.text.split('\n').find((l) => l.trim() !== '')?.trim() ?? '',
    }))
  }

  /** One line per message no claude has taken in, for `list_tasks`. */
  unreceived(): string[] {
    const from = this.now() - LISTED_MS
    const pending = this.all().filter((m) => m.state === 'sent' || (m.state === 'notReceived' && m.at >= from))
    const lines = pending.filter((m) => this.deps.mayRead(m.sessionId)).map((m) => {
      const title = fenceLine(titleShown(this.deps.titleOf(m.sessionId) ?? 'no longer in Apiary'), 80)
      return `${agentTime(m.at)} to ${title} (id: ${m.sessionId}) · ${m.state === 'sent' ? 'waiting: not taken in yet' : 'never received: its claude ended first'} · ${fenceLine(m.text, 80)}`
    })
    const hidden = pending.length - lines.length
    return hidden === 0 ? lines : [...lines, `${String(hidden)} more to sessions not shown to you.`]
  }

  pruneOlderThan(cutoffMs: number): number {
    const kept = this.all().filter((m) => m.at >= cutoffMs)
    const gone = this.all().length - kept.length
    if (gone > 0) this.save(kept)
    return gone
  }

  clear(): void { this.save([]) }

  private all(): readonly SentMessage[] { return this.deps.store.read().messages }
  private get(id: string): SentMessage | undefined { return this.all().find((m) => m.id === id) }
  private untold(): SentMessage[] { return this.all().filter((m) => m.state === 'notReceived' && !m.told && this.deps.mayRead(m.sessionId)) }

  private save(messages: readonly SentMessage[]): void {
    this.deps.store.update({ messages: [...messages] })
    const kept = new Set(messages.map((m) => m.id))
    for (const id of this.open.keys()) if (!kept.has(id)) this.open.delete(id)
    this.deps.changed()
  }

  private add(message: SentMessage): void {
    const from = this.now() - KEEP_DAYS * DAY_MS
    this.save([...this.all().filter((m) => m.at >= from), message].slice(-KEPT_MESSAGES))
    log.info('driving', 'a message from Regent', { id: message.id, sessionId: message.sessionId, state: message.state })
  }

  private become(id: string, state: SentMessage['state'], sessionId?: SessionId): void {
    const before = this.get(id)
    if (before === undefined) return
    this.save(this.all().map((m) => (m.id === id ? { ...m, state, sessionId: sessionId ?? m.sessionId } : m)))
    if (state !== before.state) log.info('driving', 'a message from Regent', { id, sessionId: sessionId ?? before.sessionId, state })
  }

  private heard(state: ChatState): void {
    for (const [id, open] of [...this.open]) {
      const message = this.get(id)
      if (message !== undefined && open.via === 'chat') this.heardOf(message, open.queuedId, state)
    }
    // After the other listeners of this state, so a "stopped" event that goes to Regent says it instead (`lostIn`).
    if (state.status === 'exited') queueMicrotask(() => { this.tellLost() })
  }

  private heardOf(message: SentMessage, queuedId: string | null, state: ChatState): void {
    const { id } = message
    if (state.queued.some((q) => q.id === queuedId)) {
      // Under a new id after `/clear`, still waiting.
      if (state.status === 'exited') this.end(id, 'notReceived', state.sessionId)
      else if (message.sessionId !== state.sessionId) this.become(id, 'sent', state.sessionId)
      return
    }
    // A `/clear` right behind it: the session it was sent to has no chat left to say it was taken in.
    const movedOn = state.previousSessionId === message.sessionId && this.deps.chat.state(state.previousSessionId) === null
    if (message.sessionId !== state.sessionId && !movedOn) return
    if (state.status === 'idle') this.end(id, 'answered')
    else if (state.status === 'exited') this.end(id, 'received')
    else if (message.state === 'sent') this.become(id, 'received')
  }

  private end(id: string, state: SentMessage['state'], sessionId?: SessionId): void {
    this.open.delete(id)
    this.become(id, state, sessionId)
  }

  private tellLost(): void {
    const lost = this.untold()
    if (lost.length === 0 || this.tell === null) return
    if (this.tell(notReceivedLabel(lost), notReceivedNote(lost, this.deps.titleOf))) this.told(lost)
  }

  /** Of the session's messages, those its transcript shows were taken in. */
  private async takenInBy(sessionId: string): Promise<Set<string>> {
    const page = await ignoreErrorsAsync(() => this.deps.transcript(sessionId), 'without a transcript nothing shows the message was taken in')
    return takenIn(page?.messages ?? [], this.all().filter((m) => m.sessionId === sessionId && m.state !== 'refused' && m.state !== 'notReceived'))
  }

  /** A run that ended between claude taking a message in and Apiary hearing of it left it `sent`: the transcript decides. */
  private async settleLeft(): Promise<void> {
    // A withheld session's transcript is not read: its messages stay `sent` for a later start.
    const left = this.left.flatMap((id) => this.get(id) ?? []).filter((m) => this.deps.mayRead(m.sessionId))
    this.left = []
    for (const sessionId of new Set(left.map((m) => m.sessionId))) {
      const taken = await this.takenInBy(sessionId)
      for (const m of left) if (m.sessionId === sessionId) this.become(m.id, taken.has(m.id) ? 'received' : 'notReceived')
    }
  }

  /** One look at the terminals that hold a message, or the turn that took one in. */
  private async look(): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      const held = [...this.open].flatMap(([id, o]) => (o.via === 'terminal' ? this.get(id) ?? [] : []))
        .filter((m) => this.deps.mayRead(m.sessionId))
      for (const sessionId of new Set(held.map((m) => m.sessionId))) {
        await this.lookAt(sessionId, held.filter((m) => m.sessionId === sessionId))
      }
      if (![...this.open.values()].some((o) => o.via === 'terminal')) { this.stopLooking?.(); this.stopLooking = null }
    } catch (e) {
      log.warn('driving', 'could not look at a terminal holding a message', { error: errorMessage(e).slice(0, 120) })
    } finally {
      this.looking = false
    }
    this.tellLost()
  }

  private async lookAt(sessionId: SessionId, held: readonly SentMessage[]): Promise<void> {
    // Asked before the transcript is read, so a terminal that ends meanwhile is judged at the next look.
    const gone = this.deps.chat.terminalsOf(sessionId).length === 0
    const waiting = held.filter((m) => m.state === 'sent')
    const taken = waiting.length === 0 ? new Set<string>() : await this.takenInBy(sessionId)
    // A message seen taken in at this look has its turn's end judged at the next: claude may not have drawn it busy yet.
    const over = !gone && held.some((m) => m.state === 'received') && !(await this.deps.chat.terminalBusy(sessionId)).busy
    for (const m of held) {
      if (m.state === 'received') {
        if (over) this.end(m.id, 'answered')
        else if (gone) this.open.delete(m.id)
      } else if (taken.has(m.id)) this.become(m.id, 'received')
      else if (gone) this.end(m.id, 'notReceived')
    }
  }
}

/** Why nothing was sent, or null when something was. A prompt holds a chat's message in its queue, but a terminal's is not typed. */
function notSent(how: SendResult | { failed: string }, inChat: boolean): string | null {
  if (typeof how === 'string') return null
  if ('failed' in how) return how.failed
  if ('elsewhere' in how) return `open in ${how.elsewhere.where}`
  return inChat ? null : 'its terminal was waiting on a prompt'
}
