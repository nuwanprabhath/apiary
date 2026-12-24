import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { IPC } from '@shared/api'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import {
  emptyChatState, isChatPermissionMode,
  type AsideTurn, type ChatDecision, type ChatElicitationAnswer, type ChatEffort, type ChatLifecycle, type ChatModel, type ChatPermissionMode, type ChatPush, type ChatState, type TerminalBusy,
} from '@shared/domain/chat'
import type { ResumeConflict } from '@shared/types'
import { chatPush } from '@shared/chatPush'
import { chatActivity, classifyActivity, type ActivityStatus } from '@shared/activity'
import type { LiveClaude } from '../claude/live/liveSessionDetector'
import type { ClaudeOneShot } from '../claude/claudeOneShot'
import { asSessionId, UUID_RE, type AccountId, type PtyId, type SessionId } from '@shared/domain/ids'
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
import { chatStartMode } from './startMode'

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
  /** The last lifecycle announced (`status|previousSessionId`) and activity seen, per session, so a
   *  stream of identical states announces nothing. Kept after the chat is forgotten (`sweep`): a late
   *  state of that run must not announce its end a second time, and the next run's `running`
   *  replaces the entry. */
  private readonly announced = new Map<string, { lifecycle: string; activity: ActivityStatus }>()
  /**
   * The last state pushed per session, what the next push is diffed against (`chatPush`).
   * Invalidated by: the chat exiting, or `sweep` forgetting it.
   */
  private readonly pushed = new Map<string, ChatState>()
  /**
   * Per window, the sessions whose next push to it goes whole: it attached since the last one (a
   * new view, or a copy that fell behind and attached again). A delta would apply only onto a state
   * it may not hold, and refetching it loses to a stream faster than the round trip (a remote copy).
   */
  private readonly owedWhole = new Map<number, Set<string>>()

  private readonly stateListeners = new Set<(state: ChatState) => void>()
  private readonly restarting = new Set<SessionId>()
  /** The outside claude the person chose to open each session beside ("Open anyway"), by pid: it does not refuse them again. */
  private readonly openedBeside = new Map<SessionId, number>()

  constructor(private readonly deps: ChatServiceDeps) {}

  /** The state last pushed to windows, not a newer one still coalescing: a window that fetches
   *  mid-stream then holds the `seq` the next delta is computed from. */
  state(sessionId: SessionId): ChatState | null {
    const current = this.deps.chats.state(sessionId)
    return current === null ? null : (this.pushed.get(current.sessionId) ?? current)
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
    const { chats, pty, resolver, configRoot } = this.deps
    const existing = chats.state(sessionId)
    if (existing !== null && existing.status !== 'exited') return existing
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
    const permissionMode = opts.permissionMode ?? chatStartMode(configRoot, cwd)
    const extra = await this.deps.playbooks.prepare(cwd, sessionId)
    const policy = await this.deps.launchPolicy(sessionId)
    return chats.start(sessionId, cwd, {
      model: opts.model, permissionMode, effort: opts.effort, ...(extra !== null ? { extra } : {}), ...(policy !== null ? { policy } : {}),
    })
  }

  /**
   * A brand-new session in `folder` (a project, or a worktree main listed), started as a chat under
   * the default account. Its file exists once claude has written its first message; a restart of
   * the chat resumes it.
   */
  async startNew(
    folder: string,
    opts: {
      model?: ChatModel; permissionMode?: ChatPermissionMode; effort?: ChatEffort
      /** An investigation: `onSessionId` hears the new id before claude launches, so the policy finds it marked. */
      investigate?: boolean; onSessionId?: (sessionId: SessionId) => void
    } = {},
  ): Promise<ChatState> {
    const { chats, resolver, accounts, configRoot } = this.deps
    const cwd = resolver.isKnownWorktree(folder) ? folder : resolver.requireFolder(folder)
    if (!existsSync(cwd)) throw new Error(`The folder no longer exists: ${cwd}`)
    const sessionId = asSessionId(randomUUID())
    const account = accounts.defaultId()
    accounts.setAccountOf(sessionId, account)
    const permissionMode = opts.permissionMode ?? chatStartMode(configRoot, cwd)
    const extra = await this.deps.playbooks.prepare(cwd, sessionId)
    if (opts.investigate === true) opts.onSessionId?.(sessionId)
    const policy = await this.deps.launchPolicy(sessionId)
    return chats.start(sessionId, cwd, {
      model: opts.model, permissionMode, effort: opts.effort, fresh: true, ...(extra !== null ? { extra } : {}), ...(policy !== null ? { policy } : {}),
    }, account)
  }

  /** Throws when a claude Apiary does not own has the session open. */
  private async refuseElsewhere(sessionId: SessionId, person: boolean): Promise<void> {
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
    const cwd = resolver.requireSession(parent).cwd
    if (!cwd || !existsSync(cwd)) throw new Error(`The folder for this session no longer exists: ${cwd ?? 'unknown'}`)
    const sessionId = asSessionId(randomUUID())
    const account = accounts.accountOf(parent)
    accounts.setAccountOf(sessionId, account)
    this.adoptions.add(sessionId)
    const policy = await this.deps.launchPolicy(parent)
    if (policy !== null) this.deps.continues(parent, sessionId)
    const extra = await this.deps.playbooks.prepare(cwd, sessionId)
    return chats.start(sessionId, cwd, {
      permissionMode: chatStartMode(configRoot, cwd), forkOf: parent, ...(extra !== null ? { extra } : {}), ...(policy !== null ? { policy } : {}),
    }, account)
  }

  /** Hears every state `onChanged` is given (observation only); returns how to stop. */
  onState(listener: (state: ChatState) => void): () => void {
    this.stateListeners.add(listener)
    return () => { this.stateListeners.delete(listener) }
  }

  /** Every running chat's state, for the work log kept across an update. */
  runningStates(): ChatState[] { return this.deps.chats.runningStates() }
  send(sessionId: SessionId, text: string): void { this.deps.chats.send(sessionId, text) }
  interrupt(sessionId: SessionId): void { this.deps.chats.interrupt(sessionId) }
  sendNow(sessionId: SessionId, queuedId: string): void { this.deps.chats.sendNow(sessionId, queuedId) }
  respond(sessionId: SessionId, requestId: string, decision: ChatDecision): void {
    this.deps.chats.respond(sessionId, requestId, decision)
  }
  answerElicitation(sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer): void {
    this.deps.chats.answerElicitation(sessionId, requestId, answer)
  }
  setPermissionMode(sessionId: SessionId, mode: ChatPermissionMode): void { this.deps.chats.setPermissionMode(sessionId, mode) }
  setModel(sessionId: SessionId, model: ChatModel): void { this.deps.chats.setModel(sessionId, model) }
  stopTask(sessionId: SessionId, taskId: string): Promise<void> { return this.deps.chats.stopTask(sessionId, taskId) }
  setEffort(sessionId: SessionId, effort: ChatEffort): void { this.deps.chats.setEffort(sessionId, effort) }
  /** The MCP card (`/mcp`): the chat's servers, after doing what it asked. The chat must be running. */
  mcp(sessionId: SessionId, request: McpRequest): Promise<McpAnswer> { return this.deps.chats.mcp(sessionId, request) }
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
      if (live.status === 'busy') throw new Error('Claude is still replying. Reload once it has finished, or stop it first.')
      await this.restartChat(sessionId, this.deps.accounts.accountOf(sessionId))
      return 'chat'
    }
    const id = ptyId ?? sessionId
    if (!pty.has(id)) return 'none'
    if ((await this.terminalBusy(sessionId)).busy) throw new Error('Claude is still working in the terminal. Reload once it has finished.')
    await terminals.respawn(sessionId, ptyId)
    return 'terminal'
  }

  /** Whether the session's chat is being stopped to start again: the `exited` it emits then is not the session ending. */
  isRestarting(sessionId: SessionId): boolean { return this.restarting.has(sessionId) }

  private async restartChat(sessionId: SessionId, accountId: AccountId): Promise<void> {
    this.restarting.add(sessionId)
    try {
      await this.restartChatNow(sessionId, accountId)
    } catch (e) {
      // Stopped and not started again: the session really ended, which the suppressed exit did not say.
      this.restarting.delete(sessionId)
      this.hear({ ...emptyChatState(sessionId), status: 'exited', error: errorMessage(e) })
      throw e
    } finally { this.restarting.delete(sessionId) }
  }

  private hear(state: ChatState): void { for (const l of this.stateListeners) l(state) }

  /** Stops the session's chat and starts it again under `accountId`, keeping its model, mode and effort. */
  private async restartChatNow(sessionId: SessionId, accountId: AccountId): Promise<void> {
    const { chats } = this.deps
    const launch = chats.launchOf(sessionId)
    if (launch === null) return
    const live = chats.state(sessionId)
    await chats.stop(sessionId)
    chats.forget(sessionId)
    // Asked again rather than reusing `launch.opts.extra`: the exit released that token, and a
    // playbook added since applies from this restart.
    const extra = await this.deps.playbooks.prepare(launch.cwd, sessionId)
    const policy = await this.deps.launchPolicy(sessionId)
    chats.start(sessionId, launch.cwd, {
      ...(policy !== null ? { policy } : {}),
      model: live?.model ?? launch.opts.model,
      permissionMode: isChatPermissionMode(live?.permissionMode) ? live.permissionMode : launch.opts.permissionMode,
      effort: live?.effort ?? launch.opts.effort,
      ...(extra !== null ? { extra } : {}),
    }, accountId)
  }

  /** The account of every live session: chats, and terminals whose session has an id. */
  liveSessionAccounts(): Record<SessionId, AccountId> {
    const out: Record<SessionId, AccountId> = {}
    for (const [id, process] of this.deps.pty.tuiProcesses()) {
      if (process.accountId !== null && UUID_RE.test(id)) out[asSessionId(id)] = process.accountId
    }
    for (const [id, account] of this.deps.chats.accounts()) out[id] = account
    return out
  }

  /** Whether a live terminal (even one still on a `new:` id) or chat runs under `accountId`. */
  accountInUse(accountId: AccountId): boolean {
    const { pty, chats } = this.deps
    return [...pty.tuiProcesses().values()].some((p) => p.accountId === accountId)
      || chats.accounts().some(([, account]) => account === accountId)
  }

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
    // The session goes on in a terminal, so the exit of its chat is not its end.
    this.restarting.add(sessionId)
    try {
      if (this.deps.chats.has(sessionId)) await this.deps.chats.stop(sessionId)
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

  /**
   * Whether stopping the session's terminal would cost anything: Claude mid-turn (read from the
   * rendered screen, as the activity dots are), or background tasks it started that have not
   * reported back (read from the session file) — they are its children and die with it. The
   * chat takes over only a terminal with neither.
   */
  async terminalBusy(sessionId: SessionId): Promise<TerminalBusy> {
    const { pty, transcripts } = this.deps
    const terminals = this.terminalsOf(sessionId)
    if (terminals.length === 0) return { busy: false, backgroundTasks: 0 }
    const busy = terminals.some((id) => classifyActivity(pty.screen(id), pty.lastOutputAt(id), Date.now(), true) !== 'idle')
    return { busy, backgroundTasks: await transcripts.runningBackgroundTasks(sessionId, Math.min(...terminals.map((id) => pty.startedAt(id)))) }
  }

  /** Every terminal on the session: the one keyed by its id, and a new session's terminal, keyed `new:…`. */
  terminalsOf(sessionId: SessionId): string[] {
    const ids = new Set(this.deps.terminalsOn(sessionId))
    if (this.deps.pty.has(sessionId)) ids.add(sessionId)
    return [...ids]
  }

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
    this.deps.attachments.attach(webContentsId, sessionId)
    const owed = this.owedWhole.get(webContentsId) ?? new Set<string>()
    owed.add(sessionId)
    this.owedWhole.set(webContentsId, owed)
  }

  detach(webContentsId: number, sessionId: SessionId): void {
    this.deps.attachments.detach(webContentsId, sessionId)
    this.owedWhole.get(webContentsId)?.delete(sessionId)
    this.sweep()
  }

  /** A window closed or reloaded. */
  detachWindow(webContentsId: number): void {
    this.deps.attachments.detachWindow(webContentsId)
    this.owedWhole.delete(webContentsId)
    this.sweep()
  }

  /** Whether window `webContentsId` is owed a whole state of any of `keys`; settles the debt. */
  private takeOwedWhole(webContentsId: number, keys: readonly string[]): boolean {
    const owed = this.owedWhole.get(webContentsId)
    if (owed === undefined) return false
    let was = false
    for (const key of keys) if (owed.delete(key)) was = true
    if (owed.size === 0) this.owedWhole.delete(webContentsId)
    return was
  }

  /** `ChatManager`'s `onChange`: every state a chat reaches. */
  onChanged(state: ChatState): void {
    if (state.previousSessionId !== null && !this.adopted.has(state.sessionId)) this.adoptions.add(state.sessionId)
    // Windows showing the session it is now on, and those still on the one `/clear` left: they
    // follow the chat until their tab does (`useChatTakeover`).
    const keys = this.keysOf(state)
    const push = chatPush(this.pushed.get(state.sessionId) ?? null, state)
    const whole: ChatPush = push.kind === 'full' ? push : { kind: 'full', state }
    this.deps.attachments.sendEach(keys, IPC.chatChanged, (wc) => [this.takeOwedWhole(wc, keys) ? whole : push])
    if (state.status === 'exited') this.pushed.delete(state.sessionId)
    else this.pushed.set(state.sessionId, state)
    this.observe(state)
    for (const listener of [...this.stateListeners]) listener(state)
    if (state.status === 'exited') this.sweep()
  }

  private keysOf(state: ChatState): string[] {
    return state.previousSessionId === null ? [state.sessionId] : [state.sessionId, state.previousSessionId]
  }

  private observe(state: ChatState): void {
    const lifecycle = `${state.status === 'exited' ? 'exited' : 'running'}|${state.previousSessionId ?? ''}`
    const activity = chatActivity(state)
    const seen = this.announced.get(state.sessionId)
    this.announced.set(state.sessionId, { lifecycle, activity })
    if (seen?.lifecycle !== lifecycle) {
      this.deps.announce({
        sessionId: state.sessionId, previousSessionId: state.previousSessionId, running: state.status !== 'exited',
      })
    }
    if (seen?.activity !== activity) this.deps.activityChanged()
  }

  /** Drops every exited chat that no window shows any more (and what is remembered about it). */
  private sweep(): void {
    const { chats, attachments } = this.deps
    for (const state of chats.exitedStates()) {
      if (this.keysOf(state).some((key) => attachments.isAttached(key))) continue
      this.pushed.delete(state.sessionId)
      chats.forget(state.sessionId)
    }
  }

  /** A side question (`/btw`), answered apart from the session (`answerAside`), so it can be asked mid-turn. */
  answerAside(sessionId: SessionId, question: string, earlier: readonly AsideTurn[] = []): Promise<string> {
    return answerAside(this.deps, sessionId, question, earlier)
  }
}
