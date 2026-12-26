import {
  CHAT_PERMISSION_MODE_LABELS, type ChatDecision, type ChatElicitationAnswer, type ChatModel, type ChatPermissionMode,
  type ChatPermissionRequest, type ChatState, type EffortId, type QueuedMessage,
} from '@shared/domain/chat'
import type { AccountId, ProviderId, SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { answerTo } from '@shared/permissionOptions'
import { PROVIDERS } from '@shared/providers'
import type { LaunchAccounts } from '../accounts/accountService'
import { log } from '../log/logger'
import { NO_SEND_NOW } from '../providers/capabilityRefusals'
import { APIARY_CLOSING } from '../providers/program/words'
import type { ChatEngine, ChatSink, ChatStart, NewChatRequest, ProviderChat } from '../providers/types'
import type { ChatLaunch } from './chatSession'

export interface ChatManagerDeps {
  /** The provider's chat part; null when it has none. */
  chatOf: (provider: ProviderId) => ProviderChat | null
  accounts: Pick<LaunchAccounts, 'accountOf' | 'setAccountOf'>
  onChange: (state: ChatState) => void
}

/** What became of an answer to a card. `gone`: answered elsewhere, or taken back. `open`: the agent did not take it, and the card stands. */
export type AnswerTaken = 'taken' | 'gone' | 'open'

interface Running {
  engine: ChatEngine
  launch: ChatLaunch
  /** Messages of the chat before this one that this one has not sent (`QueuedMessage.left`): shown beside its own. */
  left: readonly QueuedMessage[]
}

const withLeft = (state: ChatState, left: Running['left']): ChatState => (left.length === 0 ? state : { ...state, queued: [...left, ...state.queued] })
const shownState = ({ engine, left }: Running): ChatState => withLeft(engine.current, left)

/** The modes that ask before anything is changed: all a session with a launch policy may run in. */
const ASKING_MODES: readonly ChatPermissionMode[] = ['manual', 'plan']
const asks = (mode: ChatPermissionMode | undefined): mode is ChatPermissionMode => mode !== undefined && ASKING_MODES.includes(mode)

function requestOf(cwd: string, opts: ChatLaunch['opts'], account: AccountId | null): ChatStart {
  const { model, permissionMode, effort, policy, extra } = opts
  const mode = policy === undefined || asks(permissionMode) ? permissionMode : 'manual'
  return { cwd, account, policy: policy ?? null, extra: extra ?? null, options: { model, permissionMode: mode, effort } }
}

/**
 * Every session running in chat mode (see `shared/domain/chat.ts`), by session id. A session is
 * never in chat mode and in a terminal at once — two programs on one session lose a turn — so
 * `ChatService` stops one before starting the other.
 *
 * An exited session stays here (its last state, with the error that ended it) until `forget`: the
 * window still showing it asks `state` for it. `ChatService` forgets it once no window does.
 */
export class ChatManager {
  private readonly sessions = new Map<SessionId, Running>()
  /** The starts whose provider has not said which session it made. */
  private readonly creating = new Set<Promise<unknown>>()
  /** Chats that have exited and whose process has not gone yet, by session, whether forgotten or not. */
  private readonly ending = new Map<SessionId, Promise<void>>()
  /** Aborted by `stopAll`; nothing is started after. */
  private readonly closing = new AbortController()

  constructor(private readonly deps: ChatManagerDeps) {}

  /** Whether `sessionId` has a chat process that is still running. */
  has(sessionId: SessionId): boolean {
    return this.sessions.get(sessionId)?.engine.running === true
  }

  /** Whether a chat's process is on the session: running, or exited and not gone yet. */
  occupies(sessionId: SessionId): boolean { return this.has(sessionId) || this.ending.has(sessionId) }

  /** Resolves once no exited chat's process is on the session: asked before anything else is started on it. */
  async ended(sessionId: SessionId): Promise<void> { await this.ending.get(sessionId) }

  state(sessionId: SessionId): ChatState | null {
    const chat = this.sessions.get(sessionId)
    return chat === undefined ? null : shownState(chat)
  }

  /** The state of every session whose process is running. */
  runningStates(): ChatState[] {
    return [...this.sessions.values()].filter((s) => s.engine.running).map(shownState)
  }

  /** The last state of every session whose process has ended and that has not been forgotten. */
  exitedStates(): ChatState[] {
    return [...this.sessions.values()].filter((s) => !s.engine.running).map(shownState)
  }

  /** Drops an exited session; a running one is left alone, and so is one that holds the only copy of a message. */
  forget(sessionId: SessionId): void {
    const chat = this.sessions.get(sessionId)
    if (chat?.engine.running === false && shownState(chat).queued.length === 0) this.sessions.delete(sessionId)
  }

  /** The session was removed, and what was typed in it with it. */
  drop(sessionId: SessionId): void {
    if (this.sessions.get(sessionId)?.engine.running === false) this.sessions.delete(sessionId)
  }

  /** What the running chat was started with, for starting it again under another account. */
  launchOf(sessionId: SessionId): ChatLaunch | null {
    const running = this.sessions.get(sessionId)
    return running?.engine.running === true ? running.launch : null
  }

  /** The account of every running chat that has one, by the session it is on now. */
  accounts(): Array<[SessionId, AccountId]> {
    const out: Array<[SessionId, AccountId]> = []
    for (const [id, { engine, launch }] of this.sessions) {
      if (engine.running && launch.account !== null) out.push([id, launch.account])
    }
    return out
  }

  /**
   * Synchronous: `has` and `state` see the chat as soon as this returns. It runs under `account`, or
   * under the session's own when none is given (a new chat is not a new session); null is a provider
   * without accounts. What the last chat never gave its program goes out first (`QueuedMessage.left`).
   */
  start(
    sessionId: SessionId, cwd: string, opts: ChatLaunch['opts'] = {},
    account: AccountId | null = this.deps.accounts.accountOf(sessionId), provider: ProviderId = 'claude',
  ): ChatState {
    const existing = this.sessions.get(sessionId)
    if (existing?.engine.running === true) return shownState(existing)
    this.refuseWhenClosing()
    const launch: ChatLaunch = { cwd, opts, account, provider }
    // `extra` is what the caller's `PlaybookLaunch.prepare` gave for this start.
    const engine = this.partOf(provider).open(
      { ...requestOf(cwd, opts, account), sessionId, fresh: opts.fresh === true, forkOf: opts.forkOf ?? null },
      this.sinkFor(launch, () => true),
    )
    const left = existing === undefined ? [] : shownState(existing).queued
    // One that has ended already takes nothing: all of it waits for the next.
    const due = engine.running ? left.filter((q) => q.left === 'unsent') : []
    const running: Running = { engine, launch, left: left.filter((q) => !due.includes(q)) }
    this.register(running)
    for (const { text } of due) engine.send(text)
    return shownState(running)
  }

  /** A chat of a provider that picks its own ids: nobody has the id until this resolves. */
  async create(provider: ProviderId, cwd: string, opts: ChatLaunch['opts'], account: AccountId | null, onNamed: NewChatRequest['onNamed'] = null): Promise<ChatState> {
    this.refuseWhenClosing()
    const create = this.partOf(provider).create
    if (create === null) throw new Error(`${PROVIDERS[provider].text.label} takes the id it is given`)
    const launch: ChatLaunch = { cwd, opts, account, provider }
    let known = false
    const started = create({ ...requestOf(cwd, opts, account), forkOf: opts.forkOf ?? null, onNamed }, this.sinkFor(launch, () => known), this.closing.signal).then(async (engine) => {
      // It started before the abort was heard, and was not there to be stopped with the others.
      if (this.closing.signal.aborted) {
        await engine.stop()
        throw new Error(APIARY_CLOSING)
      }
      // Filed over the running one, that one could no longer be stopped.
      if (this.has(engine.sessionId)) {
        await engine.stop()
        throw new Error(`${PROVIDERS[provider].text.label} gave the new chat the conversation of one that is running`)
      }
      known = true
      return this.register({ engine, launch, left: [] })
    })
    this.creating.add(started)
    const done = (): void => { this.creating.delete(started) }
    void started.then(done, done)
    return started
  }

  private refuseWhenClosing(): void {
    if (this.closing.signal.aborted) throw new Error(APIARY_CLOSING)
  }

  private partOf(provider: ProviderId): ProviderChat {
    const part = this.deps.chatOf(provider)
    if (part === null) throw new Error(`${PROVIDERS[provider].text.label} has no chat`)
    return part
  }

  private register(running: Running): ChatState {
    const { engine } = running
    this.sessions.set(engine.sessionId, running)
    log.info('chat', 'started', { sessionId: engine.sessionId, pid: engine.pid })
    this.deps.onChange(shownState(running))
    return shownState(running)
  }

  private awaitEnd(sessionId: SessionId): void {
    const engine = this.sessions.get(sessionId)?.engine
    if (engine === undefined || engine.running) return
    const gone = engine.stop().finally(() => { if (this.ending.get(sessionId) === gone) this.ending.delete(sessionId) })
    this.ending.set(sessionId, gone)
  }

  private sinkFor(launch: ChatLaunch, heard: () => boolean): ChatSink {
    return {
      changed: (state) => {
        if (state.status === 'exited') this.awaitEnd(state.sessionId)
        if (heard()) this.deps.onChange(withLeft(state, this.sessions.get(state.sessionId)?.left ?? []))
      },
      moved: (from, to) => {
        const running = this.sessions.get(from)
        if (running === undefined) return
        // Filed under the session it now writes to, so `has`, `resume` and conflicts see it there.
        this.sessions.delete(from)
        this.sessions.set(to, running)
        // The conversation `/clear` started belongs to the account the process runs under.
        if (launch.account !== null) this.deps.accounts.setAccountOf(to, launch.account)
        log.info('chat', 'moved to a new session', { from, to })
      },
    }
  }

  send(sessionId: SessionId, text: string): void {
    const engine = this.require(sessionId)
    const chat = this.sessions.get(sessionId)
    // Sent again by the person, it is in doubt no more.
    if (chat !== undefined) chat.left = chat.left.filter((q) => q.text !== text)
    engine.send(text)
  }
  interrupt(sessionId: SessionId): void { this.require(sessionId).interrupt() }
  sendNow(sessionId: SessionId, queuedId: string): void {
    const engine = this.require(sessionId)
    if (engine.sendNow === undefined) throw this.cannot(sessionId, NO_SEND_NOW)
    engine.sendNow(queuedId)
  }
  /** One the card had, or nothing: what an agent offered is not for a window to widen. */
  respond(sessionId: SessionId, requestId: string, decision: ChatDecision): AnswerTaken {
    const engine = this.require(sessionId)
    const cardNow = (): ChatPermissionRequest | undefined => engine.current.permissions.find((p) => p.requestId === requestId)
    const card = cardNow()
    if (card === undefined) return 'gone'
    engine.respond(requestId, answerTo(card, decision))
    return cardNow() === undefined ? 'taken' : 'open'
  }
  answerElicitation(sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer): void {
    this.require(sessionId).answerElicitation(requestId, answer)
  }
  setPermissionMode(sessionId: SessionId, mode: ChatPermissionMode): void {
    const engine = this.require(sessionId)
    if (this.launchOf(sessionId)?.opts.policy !== undefined && !asks(mode)) {
      const allowed = ASKING_MODES.map((m) => CHAT_PERMISSION_MODE_LABELS[m]).join(' or ')
      throw new Error(`This session must ask before it acts, so it runs in ${allowed} only.`)
    }
    engine.setPermissionMode(mode)
  }
  setModel(sessionId: SessionId, model: ChatModel): void { this.require(sessionId).setModel(model) }
  async stopTask(sessionId: SessionId, taskId: string): Promise<void> {
    const engine = this.require(sessionId)
    if (engine.stopTask === undefined) throw this.cannot(sessionId, 'has no background tasks to stop')
    await engine.stopTask(taskId)
  }
  setEffort(sessionId: SessionId, effort: EffortId): void { this.require(sessionId).setEffort(effort) }
  async mcp(sessionId: SessionId, request: McpRequest): Promise<McpAnswer> {
    const engine = this.require(sessionId)
    if (engine.mcp === undefined) throw this.cannot(sessionId, 'has no MCP card (/mcp)')
    return engine.mcp(request)
  }

  private cannot(sessionId: SessionId, what: string): Error {
    return new Error(`${PROVIDERS[this.sessions.get(sessionId)?.launch.provider ?? 'claude'].text.label} ${what}`)
  }

  async stop(sessionId: SessionId): Promise<void> {
    await this.sessions.get(sessionId)?.engine.stop()
    await this.ended(sessionId)
  }

  async stopAll(): Promise<void> {
    this.closing.abort()
    await Promise.all([...[...this.sessions.values()].map((s) => s.engine.stop()), ...this.ending.values()])
    await Promise.allSettled([...this.creating])
  }

  private require(sessionId: SessionId): ChatEngine {
    const running = this.sessions.get(sessionId)
    if (running?.engine.running !== true) throw new Error('This session is not running as a chat')
    return running.engine
  }
}
