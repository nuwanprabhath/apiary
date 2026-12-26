import type { ChatDecision, ChatEffort, ChatElicitationAnswer, ChatModel, ChatPermissionMode, ChatState } from '@shared/domain/chat'
import type { AccountId, ProviderId, SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import type { LaunchAccounts } from '../accounts/accountService'
import { log } from '../log/logger'
import type { ChatEngine, ChatRequest, ChatSink, ProviderChat } from '../providers/types'
import type { ChatLaunch } from './chatSession'

export interface ChatManagerDeps {
  /** The provider's chat part; null when it has none. */
  chatOf: (provider: ProviderId) => ProviderChat | null
  accounts: Pick<LaunchAccounts, 'accountOf' | 'setAccountOf'>
  onChange: (state: ChatState) => void
}

const CLOSING = 'Apiary is closing'

interface Running { engine: ChatEngine; launch: ChatLaunch }

/** What a start gives its provider, but for the session it is on. */
function requestOf(cwd: string, opts: ChatLaunch['opts'], account: AccountId | null): Omit<ChatRequest, 'sessionId' | 'fresh' | 'forkOf'> {
  const { model, permissionMode, effort, policy, extra } = opts
  return { cwd, account, policy: policy ?? null, extra: extra ?? null, options: { model, permissionMode, effort } }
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
    return this.sessions.get(sessionId)?.engine.current ?? null
  }

  /** The state of every session whose process is running. */
  runningStates(): ChatState[] {
    return [...this.sessions.values()].filter((s) => s.engine.running).map((s) => s.engine.current)
  }

  /** The last state of every session whose process has ended and that has not been forgotten. */
  exitedStates(): ChatState[] {
    return [...this.sessions.values()].filter((s) => !s.engine.running).map((s) => s.engine.current)
  }

  /** Drops an exited session; a running one is left alone. */
  forget(sessionId: SessionId): void {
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
   * without accounts.
   */
  start(
    sessionId: SessionId, cwd: string, opts: ChatLaunch['opts'] = {},
    account: AccountId | null = this.deps.accounts.accountOf(sessionId), provider: ProviderId = 'claude',
  ): ChatState {
    const existing = this.sessions.get(sessionId)
    if (existing?.engine.running === true) return existing.engine.current
    this.refuseWhenClosing()
    const launch: ChatLaunch = { cwd, opts, account, provider }
    // `extra` is what the caller's `PlaybookLaunch.prepare` gave for this start.
    const engine = this.partOf(provider).open(
      { ...requestOf(cwd, opts, account), sessionId, fresh: opts.fresh === true, forkOf: opts.forkOf ?? null },
      this.sinkFor(launch, () => true),
    )
    return this.register({ engine, launch })
  }

  /** A chat of a provider that picks its own ids: nobody has the id until this resolves. */
  async create(provider: ProviderId, cwd: string, opts: ChatLaunch['opts'], account: AccountId | null): Promise<ChatState> {
    this.refuseWhenClosing()
    const create = this.partOf(provider).create
    if (create === null) throw new Error(`${PROVIDER_TEXT[provider].label} takes the id it is given`)
    const launch: ChatLaunch = { cwd, opts, account, provider }
    let known = false
    const started = create(requestOf(cwd, opts, account), this.sinkFor(launch, () => known), this.closing.signal).then(async (engine) => {
      // It started before the abort was heard, and was not there to be stopped with the others.
      if (this.closing.signal.aborted) {
        await engine.stop()
        throw new Error(CLOSING)
      }
      known = true
      return this.register({ engine, launch })
    })
    this.creating.add(started)
    const done = (): void => { this.creating.delete(started) }
    void started.then(done, done)
    return started
  }

  private refuseWhenClosing(): void {
    if (this.closing.signal.aborted) throw new Error(CLOSING)
  }

  private partOf(provider: ProviderId): ProviderChat {
    const part = this.deps.chatOf(provider)
    if (part === null) throw new Error(`${PROVIDER_TEXT[provider].label} has no chat`)
    return part
  }

  private register(running: Running): ChatState {
    const { engine } = running
    this.sessions.set(engine.sessionId, running)
    log.info('chat', 'started', { sessionId: engine.sessionId, pid: engine.pid })
    this.deps.onChange(engine.current)
    return engine.current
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
        if (heard()) this.deps.onChange(state)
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

  send(sessionId: SessionId, text: string): void { this.require(sessionId).send(text) }
  interrupt(sessionId: SessionId): void { this.require(sessionId).interrupt() }
  sendNow(sessionId: SessionId, queuedId: string): void { this.require(sessionId).sendNow(queuedId) }
  respond(sessionId: SessionId, requestId: string, decision: ChatDecision): void { this.require(sessionId).respond(requestId, decision) }
  answerElicitation(sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer): void {
    this.require(sessionId).answerElicitation(requestId, answer)
  }
  setPermissionMode(sessionId: SessionId, mode: ChatPermissionMode): void { this.require(sessionId).setPermissionMode(mode) }
  setModel(sessionId: SessionId, model: ChatModel): void { this.require(sessionId).setModel(model) }
  stopTask(sessionId: SessionId, taskId: string): Promise<void> { return this.require(sessionId).stopTask(taskId) }
  setEffort(sessionId: SessionId, effort: ChatEffort): void { this.require(sessionId).setEffort(effort) }
  mcp(sessionId: SessionId, request: McpRequest): Promise<McpAnswer> { return this.require(sessionId).mcp(request) }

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
