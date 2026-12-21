import type { ChatDecision, ChatEffort, ChatElicitationAnswer, ChatModel, ChatPermissionMode, ChatState } from '@shared/domain/chat'
import type { ReportedLimits } from './rateLimits'
import type { AccountId, SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import type { LaunchAccounts } from '../accounts/accountService'
import { buildChatCommand } from '../pty/resumeCommand'
import type { ProcessIsolation } from '../exec/processIsolation'
import { spawnLoginShell, type LoginShellSpawn } from '../exec/spawnLoginShell'
import { log } from '../log/logger'
import { ChatSession, type ChatLaunch } from './chatSession'

/** The `child_process.spawn` seam `spawnLoginShell` takes — a fake child in tests. */
export type SpawnChat = LoginShellSpawn

export interface ChatManagerDeps {
  claudeBin: () => string | undefined
  accounts: LaunchAccounts
  onChange: (state: ChatState) => void
  /** Injectable for tests; the chat runs `command` in a login shell (`spawnLoginShell`), as terminals do. */
  spawn?: SpawnChat
  /** Runs each chat apart from Apiary, so a memory kill takes one chat, not the app (`exec/processIsolation.ts`). */
  isolation?: ProcessIsolation
  onLimits?: (account: AccountId, limits: ReportedLimits) => void
}

/**
 * Every session running in chat mode (see `shared/domain/chat.ts`), by session id. A session is
 * never in chat mode and in a terminal at once — two `claude` processes on one session would both
 * append to its JSONL — so `ChatService` stops one before starting the other.
 *
 * An exited session stays here (its last state, with the error that ended it) until `forget`: the
 * window still showing it asks `state` for it. `ChatService` forgets it once no window does.
 */
export class ChatManager {
  private readonly sessions = new Map<SessionId, ChatSession>()

  constructor(private readonly deps: ChatManagerDeps) {}

  /** Whether `sessionId` has a chat process that is still running. */
  has(sessionId: SessionId): boolean {
    return this.sessions.get(sessionId)?.running === true
  }

  state(sessionId: SessionId): ChatState | null {
    return this.sessions.get(sessionId)?.current ?? null
  }

  /** The state of every session whose process is running. */
  runningStates(): ChatState[] {
    return [...this.sessions.values()].filter((s) => s.running).map((s) => s.current)
  }

  /** The last state of every session whose process has ended and that has not been forgotten. */
  exitedStates(): ChatState[] {
    return [...this.sessions.values()].filter((s) => !s.running).map((s) => s.current)
  }

  /** Drops an exited session; a running one is left alone. */
  forget(sessionId: SessionId): void {
    if (this.sessions.get(sessionId)?.running === false) this.sessions.delete(sessionId)
  }

  /** What the running chat was started with, for starting it again under another account. */
  launchOf(sessionId: SessionId): ChatLaunch | null {
    const session = this.sessions.get(sessionId)
    return session?.running === true ? session.launch : null
  }

  /** The account of every running chat, by the session it is on now. */
  accounts(): Array<[SessionId, AccountId]> {
    const out: Array<[SessionId, AccountId]> = []
    for (const [id, session] of this.sessions) {
      if (session.running && session.launch !== null) out.push([id, session.launch.account])
    }
    return out
  }

  /** Runs under `account`, or under the session's own when none is given (a new chat is not a new session). */
  start(
    sessionId: SessionId, cwd: string, opts: ChatLaunch['opts'] = {}, account: AccountId = this.deps.accounts.accountOf(sessionId),
  ): ChatState {
    const existing = this.sessions.get(sessionId)
    if (existing?.running === true) return existing.current
    // `extra` is what the caller's `PlaybookLaunch.prepare` gave for this start.
    const { extra, ...flags } = opts
    const policy = opts.policy
    const command = buildChatCommand(sessionId, { claudeBin: this.deps.claudeBin(), ...flags }, extra)
    const isolation = this.deps.isolation
    const proc = spawnLoginShell({
      command, cwd, extraEnv: { ...this.deps.accounts.launchEnv(account), ...policy?.env },
      ...(isolation !== undefined ? { isolate: { isolation, owner: { kind: 'chat', ref: sessionId } } } : {}),
    }, this.deps.spawn)
    const session = new ChatSession(sessionId, proc, (state) => {
      if (state.status === 'exited' && state.error !== null) log.warn('chat', 'exited', { sessionId: state.sessionId, error: state.error })
      this.deps.onChange(state)
    }, (from, to) => {
      // Filed under the session it now writes to, so `has`, `resume` and conflicts see it there.
      this.sessions.delete(from)
      this.sessions.set(to, session)
      // The conversation `/clear` started belongs to the account the process runs under.
      this.deps.accounts.setAccountOf(to, account)
      log.info('chat', 'moved to a new session', { from, to })
    }, (limits) => { this.deps.onLimits?.(account, limits) })
    session.launch = { cwd, opts, account }
    this.sessions.set(sessionId, session)
    log.info('chat', 'started', { sessionId, pid: proc.child.pid ?? null })
    this.deps.onChange(session.current)
    return session.current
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
    await this.sessions.get(sessionId)?.stop()
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((s) => s.stop()))
  }

  private require(sessionId: SessionId): ChatSession {
    const session = this.sessions.get(sessionId)
    if (session?.running !== true) throw new Error('This session is not running as a chat')
    return session
  }
}
