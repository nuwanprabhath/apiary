import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { newPendingPtyId } from '@shared/domain/ptyId'
import type { ConversationSync } from '../providers/conversationSync'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { errorMessage } from '@shared/errors'
import {
  emptyChatState,
  type AsideTurn, type ChatDecision, type ChatElicitationAnswer, type ChatLifecycle, type ChatModel, type ChatPermissionMode, type ChatState, type EffortId, type TerminalBusy,
} from '@shared/domain/chat'
import type { NewSessionInfo, ResumeConflict } from '@shared/types'
import { ChatDelivery } from './chatDelivery'
import type { ClaudeOneShot } from '../claude/claudeOneShot'
import { asPtyId, type AccountId, type ProviderId, type PtyId, type SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import type { SessionStore } from '../store/sessionStore'
import type { TerminalService } from '../terminals/terminalService'
import type { WindowAttachments } from '../windows/windowAttachments'
import type { TranscriptService } from '../sessions/transcriptService'
import type { AnswerTaken, ChatManager } from './chatManager'
import { answerAside } from './aside'
import { ChatAdoptions } from './chatAdoptions'
import { unaskedText, sessionInUse, type InUse, type SessionInUseDeps } from './sessionInUse'
import { refuseElsewhere } from './openElsewhere'
import { chatProvider, refusePick } from './chatLaunch'
import { restartChatOn, stillWorking } from './chatRestart'
import { ChatStarts, type ChatStartsDeps, type ExistingChat, type NewChat } from './chatStarts'
import { accountInUse, liveSessionAccounts, sessionTerminalBusy, terminalsOfSession } from './liveSessions'
import { refuseChatCommand, refuseSurfaceChange, requireChatCapability } from '../providers/capabilityRefusals'
import type { ProviderAdapter } from '../providers/types'

export interface ChatServiceDeps extends SessionInUseDeps, ChatStartsDeps {
  chats: ChatManager
  providers: ChatStartsDeps['providers']
  store: SessionStore
  terminals: TerminalService
  /** What a terminal's claude has in flight, read from the session file. */
  transcripts: TranscriptService
  /** Which windows show which session's chat; `chatChanged` goes only to those. */
  attachments: WindowAttachments
  /** Tells every window, shown or not, that a chat started, moved or ended (`chatLifecycle`). */
  announce: (change: ChatLifecycle) => void
  /** Asks the windows for the Active section again: a chat's activity has moved (`activeTabsChanged`). */
  activityChanged: () => void
  /** A fresh one-shot `claude` for a side question (`answerAside`); one per question, so two can run. */
  aside: () => ClaudeOneShot
  /** The account of a live session changed (`sessionAccountsChanged`). */
  sessionAccountsChanged: () => void
  conversations: Pick<ConversationSync, 'requireFree' | 'terminalSession' | 'newTerminalOn'>
}

/**
 * Chat mode (`main/chat/`), as a service: everything that decides *whether and how* a session
 * runs as a chat, around `ChatManager`, which only holds the processes: take-over of a terminal, the working-directory check, the permission default, the
 * `/clear` adoptions, and who gets to hear about it.
 *
 * Delivery is per window, as for ptys (`WindowAttachments`): a renderer attaches the session its
 * pane shows (`chatAttach`) and gets that chat's `chatChanged` only, instead of every window
 * getting every chat's state about every 120 ms (and only the fields that changed, `ChatPush`). What every window does need to hear —
 * a chat took the terminal over, or `/clear` moved it onto a new session — travels separately as
 * the rare, tiny `chatLifecycle`.
 *
 * An exited chat is dropped from the manager once no window shows it; while one does, its last
 * state stays available to that window (a reload asks for it again).
 */
export class ChatService {
  private readonly adoptions: ChatAdoptions
  private readonly delivery: ChatDelivery
  private readonly stateListeners = new Set<(state: ChatState) => void>()
  private readonly restarting = new Set<SessionId>()
  private readonly starts: ChatStarts

  constructor(private readonly deps: ChatServiceDeps) {
    this.delivery = new ChatDelivery(deps)
    this.adoptions = new ChatAdoptions(deps.store)
    this.starts = new ChatStarts(deps, this.adoptions)
  }

  /** A chat holds the session, one is being opened, or the process of the last one has not gone yet. */
  holds(sessionId: SessionId): boolean {
    return this.starts.isOpening(sessionId) || this.deps.chats.occupies(sessionId)
  }

  isOpening(sessionId: SessionId): boolean { return this.starts.isOpening(sessionId) }
  opensTerminal(sessionId: SessionId): boolean { return this.starts.claims.isOpening(sessionId, 'terminal') }
  madeByChat(sessionId: SessionId): boolean { return this.starts.madeByChat(sessionId) }

  private providerOf(sessionId: SessionId): ProviderAdapter { return chatProvider(this.deps.chats, this.deps.providers, sessionId) }

  /** Throws, naming the provider, when the session's is switched off. */
  requireEnabled(sessionId: SessionId): void { this.deps.providers.requireEnabled(this.providerOf(sessionId).id) }

  /** The state last pushed to windows, not a newer one still coalescing: a window that fetches
   *  mid-stream then holds the `seq` the next delta is computed from. */
  state(sessionId: SessionId): ChatState | null {
    const current = this.deps.chats.state(sessionId)
    return current === null ? null : this.delivery.lastPushed(current)
  }

  start(sessionId: SessionId, opts: ExistingChat): Promise<ChatState> { return this.starts.start(sessionId, opts) }
  startNew(folder: string, opts?: NewChat): Promise<ChatState> { return this.starts.startNew(folder, opts) }
  async startIn(cwd: string, provider: ProviderId): Promise<NewSessionInfo> {
    const { sessionId } = await this.startNew(cwd, { provider })
    return { ptyId: newPendingPtyId(randomUUID()), cwd, label: basename(cwd) || cwd, provider, sessionId }
  }
  startFork(parent: SessionId): Promise<ChatState> { return this.starts.startFork(parent) }

  /** Hears every state `onChanged` is given (observation only); returns how to stop. */
  onState(listener: (state: ChatState) => void): () => void {
    this.stateListeners.add(listener)
    return () => { this.stateListeners.delete(listener) }
  }

  /** Every running chat's state, for the work log kept across an update. */
  runningStates(): ChatState[] { return this.deps.chats.runningStates() }
  send(sessionId: SessionId, text: string): void {
    // A chat stays open when its agent is switched off; what is typed must not reach that agent's company any more.
    this.requireEnabled(sessionId)
    refuseChatCommand(this.deps.providers, this.providerOf(sessionId).id, text)
    this.deps.chats.send(sessionId, text)
  }
  interrupt(sessionId: SessionId): void { this.deps.chats.interrupt(sessionId) }
  sendNow(sessionId: SessionId, queuedId: string): void {
    requireChatCapability(this.deps.providers, this.providerOf(sessionId).id, 'sendNow')
    this.deps.chats.sendNow(sessionId, queuedId)
  }
  respond(sessionId: SessionId, requestId: string, decision: ChatDecision): AnswerTaken {
    return this.deps.chats.respond(sessionId, requestId, decision)
  }
  answerElicitation(sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer): void {
    this.deps.chats.answerElicitation(sessionId, requestId, answer)
  }
  setPermissionMode(sessionId: SessionId, mode: ChatPermissionMode): void { this.deps.chats.setPermissionMode(sessionId, mode) }
  setModel(sessionId: SessionId, model: ChatModel): void {
    refusePick(this.deps, sessionId, { model })
    this.deps.chats.setModel(sessionId, model)
  }
  stopTask(sessionId: SessionId, taskId: string): Promise<void> { return this.deps.chats.stopTask(sessionId, taskId) }
  setEffort(sessionId: SessionId, effort: EffortId): void {
    refusePick(this.deps, sessionId, { effort })
    this.deps.chats.setEffort(sessionId, effort)
  }
  /** The MCP card (`/mcp`): the chat's servers, after doing what it asked. The chat must be running. */
  async mcp(sessionId: SessionId, request: McpRequest): Promise<McpAnswer> {
    requireChatCapability(this.deps.providers, this.providerOf(sessionId).id, 'mcpCard')
    return this.deps.chats.mcp(sessionId, request)
  }
  async stop(sessionId: SessionId): Promise<void> { await this.deps.chats.stop(sessionId) }
  async stopAll(): Promise<void> { await this.deps.chats.stopAll() }

  /**
   * Runs the session under another account from now on. A chat is stopped and started again with
   * the model, mode and effort it had; a terminal's `claude` is killed and the resume command
   * spawned on the same pty id (`new:…` for a session started from "+"), so its tab stays; with nothing running
   * only the choice is stored.
   */
  async switchAccount(sessionId: SessionId, accountId: AccountId): Promise<void> {
    const { chats, accounts } = this.deps
    const adapter = this.providerOf(sessionId)
    if (adapter.accounts === null) throw new Error(`${PROVIDERS[adapter.id].text.label} has no accounts`)
    accounts.setAccountOf(sessionId, accountId)
    if (chats.launchOf(sessionId) !== null) await this.restartChat(sessionId, accountId)
    else for (const id of this.terminalsOf(sessionId)) await this.respawn(sessionId, id === sessionId ? null : asPtyId(id))
    this.deps.sessionAccountsChanged()
  }

  /**
   * Starts the session's `claude` again on the same conversation, so it reads its settings and MCP
   * servers afresh (a server added with `claude mcp add` reaches only a process started after it).
   * A chat comes back with the model, mode and effort it had; a terminal is respawned under the pty
   * id its tab shows (`ptyId`, for a session started from "+"). Refused while Claude is replying,
   * which would cut the turn short.
   */
  async reload(sessionId: SessionId, ptyId: PtyId | null): Promise<'chat' | 'terminal' | 'none'> {
    const { chats, pty } = this.deps
    const live = chats.state(sessionId)
    if (live !== null && live.status !== 'exited') {
      if (live.status === 'busy') throw stillWorking(this.providerOf(sessionId).id, 'chat')
      await this.restartChat(sessionId, this.deps.accounts.accountOf(sessionId))
      return 'chat'
    }
    const id = ptyId ?? sessionId
    if (!pty.has(id)) return 'none'
    if ((await this.terminalBusy(sessionId)).busy) throw stillWorking(this.providerOf(sessionId).id, 'terminal')
    await this.respawn(sessionId, ptyId)
    return 'terminal'
  }

  /** Whether the session's chat is being stopped to start again: the `exited` it emits then is not the session ending. */
  isRestarting(sessionId: SessionId): boolean { return this.restarting.has(sessionId) }

  private respawn(sessionId: SessionId, ptyId: PtyId | null): Promise<void> {
    return this.starts.claims.during(sessionId, 'terminal', () => this.deps.terminals.respawn(sessionId, ptyId))
  }

  private restartChat(sessionId: SessionId, accountId: AccountId): Promise<void> {
    return this.starts.claims.during(sessionId, 'chat', () => this.stopAndStart(sessionId, accountId))
  }

  private async stopAndStart(sessionId: SessionId, accountId: AccountId): Promise<void> {
    const provider = this.providerOf(sessionId).id
    this.restarting.add(sessionId)
    try {
      await restartChatOn(this.deps, sessionId, accountId)
    } catch (e) {
      // Stopped and not started again: the session really ended, which the suppressed exit did not say.
      this.restarting.delete(sessionId)
      this.hear({ ...emptyChatState(sessionId, provider), status: 'exited', error: errorMessage(e) })
      throw e
    } finally { this.restarting.delete(sessionId) }
  }

  private hear(state: ChatState): void { for (const l of this.stateListeners) l(state) }

  /** The account of every live session: chats, and terminals whose session has an id. */
  liveSessionAccounts(): Record<SessionId, AccountId> { return liveSessionAccounts(this.deps) }

  /** Whether a live terminal (even one still on a `new:` id) or chat runs under `accountId`. */
  accountInUse(accountId: AccountId): boolean { return accountInUse(this.deps, accountId) }

  /**
   * Opens the session in its terminal. One process per session: two `claude`s on one session
   * would both append to its JSONL, so a running chat is stopped first, and one open in a program
   * Apiary does not own is refused unless `anyway` (the person's "Open anyway"). Where Apiary
   * already has a process on it, none is added, so there is nothing to refuse.
   */
  resumeInTerminal(sessionId: SessionId, ptyId: PtyId | null = null, anyway = false): Promise<void> {
    return this.starts.claims.during(sessionId, 'terminal', () => this.toTerminal(sessionId, ptyId, anyway))
  }

  private async toTerminal(sessionId: SessionId, ptyId: PtyId | null, anyway: boolean): Promise<void> {
    if (anyway) {
      this.starts.openedBeside.set(sessionId, new Set((await this.deps.running.look()).elsewhere(sessionId).map((r) => r.pid)))
    } else if (!this.deps.chats.has(sessionId) && !this.deps.pty.has(ptyId ?? sessionId)) await refuseElsewhere(this.deps, sessionId)
    // Refused while the chat still runs, not after it has been stopped for a terminal that cannot start.
    if (this.deps.chats.has(sessionId)) {
      this.starts.folderOf(sessionId)
      await this.deps.terminals.refuseResume(sessionId)
      refuseSurfaceChange(this.deps.providers, this.providerOf(sessionId).id, 'terminal')
    }
    // The session goes on in a terminal, so the exit of its chat is not its end.
    this.restarting.add(sessionId)
    try {
      await this.deps.chats.stop(sessionId)
    } finally { this.restarting.delete(sessionId) }
    return this.deps.terminals.resume(sessionId, ptyId)
  }

  async checkConflict(sessionId: SessionId): Promise<ResumeConflict | null> {
    // A chat this app is running is not "someone else's" process: opening the session in a
    // terminal stops it (see `resumeInTerminal`), so it must not raise the conflict dialog.
    if (this.deps.chats.has(sessionId)) return null
    const [other] = (await this.deps.running.look()).elsewhere(sessionId)
    return other === undefined ? null : { sessionId, pid: other.pid }
  }

  /** The session's agent runs in a program Apiary did not start that does not say which conversation it has open. */
  async mayBeOpenElsewhere(sessionId: SessionId): Promise<boolean> {
    const adapter = this.deps.providers.ofSession(sessionId)
    return adapter !== null && (await this.deps.running.look()).hasUnnamed(adapter.id)
  }

  terminalBusy(sessionId: SessionId): Promise<TerminalBusy> { return sessionTerminalBusy(this.deps, sessionId) }

  terminalsOf(sessionId: SessionId): string[] { return terminalsOfSession(this.deps, sessionId) }

  /** Why the conversation cannot be erased now, where nobody is there to ask; null when it can. */
  async inUse(sessionId: SessionId, endIdleChat = false): Promise<string | null> {
    const use = await sessionInUse(this, this.deps, sessionId, { endIdleChat })
    return use === null ? null : unaskedText(use)
  }

  /** What keeps a person from removing it. `anyway`: they were told that Apiary cannot tell whether it runs elsewhere. */
  keptBy(sessionId: SessionId, anyway: boolean): Promise<InUse | null> {
    return sessionInUse(this, this.deps, sessionId, { endIdleChat: true, anyway })
  }

  /** Makes the sessions chats made part of the library, once their file has been scanned. */
  adoptSessions(): void { this.adoptions.adopt() }

  /** A window's pane shows this session: its chat updates go to that window from now on. */
  attach(webContentsId: number, sessionId: SessionId): void {
    this.delivery.attach(webContentsId, sessionId)
  }

  detach(webContentsId: number, sessionId: SessionId): void { this.delivery.detach(webContentsId, sessionId) }

  /** A window closed or reloaded. */
  detachWindow(webContentsId: number): void { this.delivery.detachWindow(webContentsId) }

  /** `ChatManager`'s `onChange`: every state a chat reaches. */
  onChanged(state: ChatState): void {
    this.adoptions.heard(state)
    this.delivery.push(state)
    for (const listener of [...this.stateListeners]) listener(state)
    if (state.status === 'exited') this.delivery.sweep()
  }

  /** A side question (`/btw`), answered apart from the session (`answerAside`), so it can be asked mid-turn. */
  async answerAside(sessionId: SessionId, question: string, earlier: readonly AsideTurn[] = []): Promise<string> {
    requireChatCapability(this.deps.providers, this.providerOf(sessionId).id, 'aside')
    return answerAside(this.deps, sessionId, question, earlier)
  }
}
