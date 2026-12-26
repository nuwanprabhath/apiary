import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import { newPendingPtyId } from '@shared/domain/ptyId'
import type { ConversationSync } from '../providers/conversationSync'
import type { ProviderRegistry } from '../providers/registry'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import {
  emptyChatState,
  type AsideTurn, type ChatDecision, type ChatElicitationAnswer, type ChatEffort, type ChatLifecycle, type ChatModel, type ChatPermissionMode, type ChatState, type TerminalBusy,
} from '@shared/domain/chat'
import type { NewSessionInfo, ResumeConflict } from '@shared/types'
import { ChatDelivery } from './chatDelivery'
import type { LiveClaude } from '../claude/live/liveSessionDetector'
import type { ClaudeOneShot } from '../claude/claudeOneShot'
import { asSessionId, type AccountId, type ProviderId, type PtyId, type SessionId } from '@shared/domain/ids'
import type { LaunchAccounts } from '../accounts/accountService'
import type { PtyManager } from '../pty/ptyManager'
import type { LaunchPlaybooks, LaunchPolicy } from '../pty/resumeCommand'
import type { SessionResolver } from '../sessions/sessionResolver'
import type { SessionStore } from '../store/sessionStore'
import type { TerminalService } from '../terminals/terminalService'
import type { WindowAttachments } from '../windows/windowAttachments'
import type { TranscriptService } from '../sessions/transcriptService'
import type { ChatManager } from './chatManager'
import { answerAside } from './aside'
import { SessionOpenElsewhereError } from './openElsewhere'
import { accountFor, chatProvider, modelFor, newChatModel, playbookExtra, policyOption, requireChat, startMode } from './chatLaunch'
import { restartChatOn } from './chatRestart'
import { accountInUse, liveSessionAccounts, sessionTerminalBusy, terminalsOfSession } from './liveSessions'
import { refuseChatCommand, refuseHeldElsewhere, refuseUnenforceable, requireChatCapability } from '../providers/capabilityRefusals'
import type { ProviderAdapter } from '../providers/types'

export interface ChatServiceDeps {
  /** Built in the container with `onChange` pointing back at `ChatService.onChanged`. */
  chats: ChatManager
  pty: PtyManager
  resolver: SessionResolver
  store: SessionStore
  terminals: TerminalService
  /** What a terminal's claude has in flight, read from the session file. */
  transcripts: TranscriptService
  /** Claude Code's config root, for its settings (`chatStartMode`). */
  configRoot: string
  /** Which windows show which session's chat; `chatChanged` goes only to those. */
  attachments: WindowAttachments
  /** Tells every window, shown or not, that a chat started, moved or ended (`chatLifecycle`). */
  announce: (change: ChatLifecycle) => void
  /** Asks the windows for the Active section again: a chat's activity has moved (`activeTabsChanged`). */
  activityChanged: () => void
  accounts: LaunchAccounts
  /** A fresh one-shot `claude` for a side question (`answerAside`); one per question, so two can run. */
  aside: () => ClaudeOneShot
  /** The account of a live session changed (`sessionAccountsChanged`). */
  sessionAccountsChanged: () => void
  /** A claude on the session that neither Apiary nor anything it runs started, looked for now; null when there is none. */
  elsewhere: (sessionId: SessionId) => Promise<LiveClaude | null>
  /** The live terminals whose claude is on a session, by pty id (`ptysOnSession`), including a new session's `new:…` one. */
  terminalsOn: (sessionId: SessionId) => string[]
  /** Asked before every chat starts: the playbook flags, if the session's project has any. */
  playbooks: LaunchPlaybooks
  /** A fork of a restricted session: `child` is restricted as `parent` is, from its next launch on. */
  continues: (parent: SessionId, child: SessionId) => void
  /** Asked on every start, fresh or resumed: the restrictions and env a session always launches with (investigations), or null. */
  launchPolicy: (sessionId: SessionId) => Promise<LaunchPolicy | null>
  providers: Pick<ProviderRegistry, 'ofSession' | 'requireEnabled' | 'get' | 'state' | 'defaultModel'>
  conversations: Pick<ConversationSync, 'requireFree' | 'terminalSession'>
  /** Scans new session files into the store: the row of a chat whose provider picked its id. */
  scan: () => Promise<unknown>
}

interface NewChat {
  model?: ChatModel
  permissionMode?: ChatPermissionMode
  effort?: ChatEffort
  /** Claude when left out. */
  provider?: ProviderId
  /** An investigation: `onSessionId` hears the new id before claude launches, so the policy finds it marked. */
  investigate?: boolean
  onSessionId?: (sessionId: SessionId) => void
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
  /**
   * Sessions a chat moved onto with `/clear`, waiting for their file to be scanned. They belong in
   * the library as much as the session they continue — the window's tab follows the chat onto
   * them — but a folder without auto-import would otherwise leave them undiscovered-only.
   */
  private readonly adoptions = new Set<string>()
  /** Adopted already: every later state of that chat still names the session it left, and an
   *  adoption must not undo the user archiving the session afterwards. */
  private readonly adopted = new Set<string>()
  private readonly delivery: ChatDelivery
  private readonly stateListeners = new Set<(state: ChatState) => void>()
  private readonly restarting = new Set<SessionId>()
  /** The outside claude the person chose to open each session beside ("Open anyway"), by pid: it does not refuse them again. */
  private readonly openedBeside = new Map<SessionId, number>()

  /** Sessions whose chat is being opened: not yet in the manager, and already taken. */
  private readonly opening = new Set<SessionId>()
  /** Every session a chat was opened on in this run. */
  private readonly opened = new Set<SessionId>()

  constructor(private readonly deps: ChatServiceDeps) {
    this.delivery = new ChatDelivery(deps)
  }

  /** A chat holds the session, one is being opened, or the process of the last one has not gone yet. */
  holds(sessionId: SessionId): boolean {
    return this.opening.has(sessionId) || this.deps.chats.occupies(sessionId)
  }

  isOpening(sessionId: SessionId): boolean { return this.opening.has(sessionId) }

  /** A chat was started on the session in this run; one still being opened may yet be refused. */
  madeByChat(sessionId: SessionId): boolean { return this.opened.has(sessionId) }

  /** The provider to open an existing session with; refuses, before anything is ended, what cannot be opened. */
  private async openable(sessionId: SessionId): Promise<ProviderAdapter> {
    const adapter = this.deps.providers.ofSession(sessionId)
    this.deps.providers.requireEnabled(adapter.id)
    requireChat(adapter)
    await this.deps.conversations.requireFree(sessionId)
    await refuseUnenforceable(adapter, () => this.deps.launchPolicy(sessionId))
    return adapter
  }

  private providerOf(sessionId: SessionId): ProviderAdapter { return chatProvider(this.deps.chats, this.deps.providers, sessionId) }

  /** Throws, naming the provider, when the session's is switched off. */
  requireEnabled(sessionId: SessionId): void { this.deps.providers.requireEnabled(this.providerOf(sessionId).id) }

  /** The state last pushed to windows, not a newer one still coalescing: a window that fetches
   *  mid-stream then holds the `seq` the next delta is computed from. */
  state(sessionId: SessionId): ChatState | null {
    const current = this.deps.chats.state(sessionId)
    return current === null ? null : this.delivery.lastPushed(current)
  }

  /**
   * Starts `sessionId` in chat mode, or returns the chat already running. A session running in a
   * terminal is refused unless `takeOver` — then that terminal's `claude` is stopped first, and
   * the chat resumes the same conversation. One open in a program Apiary does not own is refused
   * with `SessionOpenElsewhereError` before anything is stopped; `person` (the window's own start)
   * lets through the one the person already chose to open it beside.
   */
  async start(
    sessionId: SessionId,
    opts: { takeOver: boolean; model?: ChatModel; permissionMode?: ChatPermissionMode; effort?: ChatEffort; person?: true },
  ): Promise<ChatState> {
    const existing = this.deps.chats.state(sessionId)
    if (existing !== null && existing.status !== 'exited') return existing
    this.opening.add(sessionId)
    try {
      const adapter = await this.openable(sessionId)
      const started = await this.startExisting(adapter, sessionId, opts)
      this.opened.add(sessionId)
      return started
    } finally { this.opening.delete(sessionId) }
  }

  private async startExisting(
    adapter: ProviderAdapter,
    sessionId: SessionId,
    opts: { takeOver: boolean; model?: ChatModel; permissionMode?: ChatPermissionMode; effort?: ChatEffort; person?: true },
  ): Promise<ChatState> {
    const { chats, pty, resolver, configRoot } = this.deps
    if (this.terminalsOf(sessionId).length > 0 && !opts.takeOver) throw new Error('This session is running in its terminal')
    await this.refuseElsewhere(sessionId, opts.person === true)
    const terminals = this.terminalsOf(sessionId)
    if (terminals.length > 0) {
      const results = await Promise.all(terminals.map((id) => pty.killAndWait(id)))
      if (results.includes('alive')) throw new Error("The session's terminal did not stop")
    }
    const session = resolver.requireSession(sessionId)
    const cwd = session.cwd
    if (!cwd || !existsSync(cwd)) {
      throw new Error(`The folder for this session no longer exists: ${cwd ?? 'unknown'}`)
    }
    const permissionMode = opts.permissionMode ?? startMode(adapter, configRoot, cwd)
    const extra = await playbookExtra(adapter, () => this.deps.playbooks.prepare(cwd, sessionId))
    const policy = await policyOption(this.deps.launchPolicy, sessionId)
    await chats.ended(sessionId)
    return chats.start(sessionId, cwd, {
      model: modelFor(this.deps.providers, adapter.id, opts.model), permissionMode, effort: opts.effort, ...extra, ...policy,
    }, accountFor(adapter, () => this.deps.accounts.accountOf(sessionId)), adapter.id)
  }

  /**
   * A brand-new session in `folder` (a project, or a worktree main listed), started as a chat under
   * the default account. Its file exists once claude has written its first message; a restart of
   * the chat resumes it.
   */
  async startNew(folder: string, opts: NewChat = {}): Promise<ChatState> {
    const { chats, resolver, accounts, configRoot, providers } = this.deps
    const adapter = providers.get(opts.provider ?? 'claude')
    providers.requireEnabled(adapter.id)
    const chat = requireChat(adapter)
    const cwd = resolver.isKnownWorktree(folder) ? folder : resolver.requireFolder(folder)
    if (!existsSync(cwd)) throw new Error(`The folder no longer exists: ${cwd}`)
    // Refused before there is an id to mark: an investigation never runs unguarded.
    if (opts.investigate === true && !adapter.capabilities.residents) throw new Error(`${PROVIDER_TEXT[adapter.id].label} cannot run an investigation`)
    if (chat.create !== null) return this.createNew(adapter.id, cwd, opts)
    const sessionId = asSessionId(randomUUID())
    this.opened.add(sessionId)
    const account = accountFor(adapter, () => accounts.defaultId())
    if (account !== null) accounts.setAccountOf(sessionId, account)
    const permissionMode = opts.permissionMode ?? startMode(adapter, configRoot, cwd)
    const extra = await playbookExtra(adapter, () => this.deps.playbooks.prepare(cwd, sessionId))
    if (opts.investigate === true) opts.onSessionId?.(sessionId)
    const policy = await policyOption(this.deps.launchPolicy, sessionId)
    return chats.start(sessionId, cwd, {
      model: newChatModel(providers, adapter.id, opts.model), permissionMode, effort: opts.effort, fresh: true, ...extra, ...policy,
    }, account, adapter.id)
  }

  /** A new chat of a provider that picks its own id. Its row is read once the provider has made it. */
  private async createNew(provider: ProviderId, cwd: string, opts: NewChat): Promise<ChatState> {
    const state = await this.deps.chats.create(provider, cwd, {
      model: newChatModel(this.deps.providers, provider, opts.model), permissionMode: opts.permissionMode, effort: opts.effort,
    }, null)
    this.opened.add(state.sessionId)
    this.adoptions.add(state.sessionId)
    await this.deps.scan()
    this.adoptSessions()
    return state
  }

  async startIn(cwd: string, provider: ProviderId): Promise<NewSessionInfo> {
    const { sessionId } = await this.startNew(cwd, { provider })
    return { ptyId: newPendingPtyId(randomUUID()), cwd, label: basename(cwd) || cwd, provider, sessionId }
  }

  /** Throws when a claude Apiary does not own has the session open. */
  private async refuseElsewhere(sessionId: SessionId, person: boolean): Promise<void> {
    await refuseHeldElsewhere(this.deps.providers.ofSession(sessionId), sessionId)
    const other = await this.deps.elsewhere(sessionId)
    if (other === null || (person && this.openedBeside.get(sessionId) === other.pid)) return
    log.info('chat', 'not started: the session is open elsewhere', { sessionId, pid: other.pid, entrypoint: other.entrypoint, status: other.status })
    throw new SessionOpenElsewhereError(other)
  }

  /**
   * A chat on a fork of `parent`: `claude --resume <parent> --fork-session --session-id <new>`, which
   * replays the conversation into a new session and leaves the original, wherever it runs, untouched.
   * It runs under the parent's account and restrictions.
   */
  async startFork(parent: SessionId): Promise<ChatState> {
    const { chats, resolver, accounts, configRoot } = this.deps
    const adapter = await this.openable(parent)
    if (adapter.capabilities.chat?.fork !== true) throw new Error(`${PROVIDER_TEXT[adapter.id].label} cannot fork a session`)
    const cwd = resolver.requireSession(parent).cwd
    if (!cwd || !existsSync(cwd)) throw new Error(`The folder for this session no longer exists: ${cwd ?? 'unknown'}`)
    const sessionId = asSessionId(randomUUID())
    const account = accountFor(adapter, () => accounts.accountOf(parent))
    if (account !== null) accounts.setAccountOf(sessionId, account)
    this.adoptions.add(sessionId)
    this.opened.add(sessionId)
    const policy = await policyOption(this.deps.launchPolicy, parent)
    if (policy.policy !== undefined) this.deps.continues(parent, sessionId)
    const extra = await playbookExtra(adapter, () => this.deps.playbooks.prepare(cwd, sessionId))
    return chats.start(sessionId, cwd, {
      permissionMode: startMode(adapter, configRoot, cwd), forkOf: parent, ...extra, ...policy,
    }, account, adapter.id)
  }

  /** Hears every state `onChanged` is given (observation only); returns how to stop. */
  onState(listener: (state: ChatState) => void): () => void {
    this.stateListeners.add(listener)
    return () => { this.stateListeners.delete(listener) }
  }

  /** Every running chat's state, for the work log kept across an update. */
  runningStates(): ChatState[] { return this.deps.chats.runningStates() }
  send(sessionId: SessionId, text: string): void {
    refuseChatCommand(this.providerOf(sessionId), text)
    this.deps.chats.send(sessionId, text)
  }
  interrupt(sessionId: SessionId): void { this.deps.chats.interrupt(sessionId) }
  sendNow(sessionId: SessionId, queuedId: string): void { this.deps.chats.sendNow(sessionId, queuedId) }
  respond(sessionId: SessionId, requestId: string, decision: ChatDecision): void {
    this.deps.chats.respond(sessionId, requestId, decision)
  }
  answerElicitation(sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer): void {
    this.deps.chats.answerElicitation(sessionId, requestId, answer)
  }
  setPermissionMode(sessionId: SessionId, mode: ChatPermissionMode): void { this.deps.chats.setPermissionMode(sessionId, mode) }
  setModel(sessionId: SessionId, model: ChatModel): void {
    const own = modelFor(this.deps.providers, this.providerOf(sessionId).id, model)
    if (own !== undefined) this.deps.chats.setModel(sessionId, own)
  }
  stopTask(sessionId: SessionId, taskId: string): Promise<void> { return this.deps.chats.stopTask(sessionId, taskId) }
  setEffort(sessionId: SessionId, effort: ChatEffort): void { this.deps.chats.setEffort(sessionId, effort) }
  /** The MCP card (`/mcp`): the chat's servers, after doing what it asked. The chat must be running. */
  async mcp(sessionId: SessionId, request: McpRequest): Promise<McpAnswer> {
    requireChatCapability(this.providerOf(sessionId), 'mcpCard')
    return this.deps.chats.mcp(sessionId, request)
  }
  async stop(sessionId: SessionId): Promise<void> { await this.deps.chats.stop(sessionId) }
  async stopAll(): Promise<void> { await this.deps.chats.stopAll() }

  /**
   * Runs the session under another account from now on. A chat is stopped and started again with
   * the model, mode and effort it had; a terminal's `claude` is killed and the resume command
   * spawned on the same pty id, so the windows showing it keep their tab; with nothing running
   * only the choice is stored.
   */
  async switchAccount(sessionId: SessionId, accountId: AccountId): Promise<void> {
    const { chats, pty, accounts, terminals } = this.deps
    const adapter = this.providerOf(sessionId)
    if (adapter.accounts === null) throw new Error(`${PROVIDER_TEXT[adapter.id].label} has no accounts`)
    accounts.setAccountOf(sessionId, accountId)
    if (chats.launchOf(sessionId) !== null) await this.restartChat(sessionId, accountId)
    else if (pty.has(sessionId)) await terminals.respawn(sessionId)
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
    const { chats, pty, terminals } = this.deps
    const live = chats.state(sessionId)
    if (live !== null && live.status !== 'exited') {
      if (live.status === 'busy') throw new Error(`${PROVIDER_TEXT[this.providerOf(sessionId).id].label} is still replying. Reload once it has finished, or stop it first.`)
      await this.restartChat(sessionId, this.deps.accounts.accountOf(sessionId))
      return 'chat'
    }
    const id = ptyId ?? sessionId
    if (!pty.has(id)) return 'none'
    if ((await this.terminalBusy(sessionId)).busy) {
      throw new Error(`${PROVIDER_TEXT[this.providerOf(sessionId).id].label} is still working in the terminal. Reload once it has finished.`)
    }
    await terminals.respawn(sessionId, ptyId)
    return 'terminal'
  }

  /** Whether the session's chat is being stopped to start again: the `exited` it emits then is not the session ending. */
  isRestarting(sessionId: SessionId): boolean { return this.restarting.has(sessionId) }

  private async restartChat(sessionId: SessionId, accountId: AccountId): Promise<void> {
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
  async resumeInTerminal(sessionId: SessionId, ptyId: PtyId | null = null, anyway = false): Promise<void> {
    if (anyway) {
      const other = await this.deps.elsewhere(sessionId)
      if (other !== null) this.openedBeside.set(sessionId, other.pid)
    } else if (!this.deps.chats.has(sessionId) && !this.deps.pty.has(ptyId ?? sessionId)) await this.refuseElsewhere(sessionId, false)
    // Refused while the chat still runs, not after it has been stopped for a terminal that cannot start.
    if (this.deps.chats.has(sessionId)) await this.deps.terminals.refuseResume(sessionId)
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
    const other = await this.deps.elsewhere(sessionId)
    return other === null ? null : { sessionId, pid: other.pid }
  }

  terminalBusy(sessionId: SessionId): Promise<TerminalBusy> { return sessionTerminalBusy(this.deps, sessionId) }

  terminalsOf(sessionId: SessionId): string[] { return terminalsOfSession(this.deps, sessionId) }

  /** Makes the sessions chats moved onto part of the library, once their file has been scanned. */
  adoptSessions(): void {
    for (const id of [...this.adoptions]) {
      if (this.deps.store.getSession(id) === null) continue
      this.deps.store.setImported([id], true)
      this.adoptions.delete(id)
      this.adopted.add(id)
    }
  }

  /** A window's pane shows this session: its chat updates go to that window from now on. */
  attach(webContentsId: number, sessionId: SessionId): void {
    this.delivery.attach(webContentsId, sessionId)
  }

  detach(webContentsId: number, sessionId: SessionId): void { this.delivery.detach(webContentsId, sessionId) }

  /** A window closed or reloaded. */
  detachWindow(webContentsId: number): void { this.delivery.detachWindow(webContentsId) }

  /** `ChatManager`'s `onChange`: every state a chat reaches. */
  onChanged(state: ChatState): void {
    if (state.previousSessionId !== null && !this.adopted.has(state.sessionId)) this.adoptions.add(state.sessionId)
    this.delivery.push(state)
    for (const listener of [...this.stateListeners]) listener(state)
    if (state.status === 'exited') this.delivery.sweep()
  }

  /** A side question (`/btw`), answered apart from the session (`answerAside`), so it can be asked mid-turn. */
  async answerAside(sessionId: SessionId, question: string, earlier: readonly AsideTurn[] = []): Promise<string> {
    requireChatCapability(this.providerOf(sessionId), 'aside')
    return answerAside(this.deps, sessionId, question, earlier)
  }
}
