/** Starting a session as a chat: an existing one, a new one, or a fork. What it refuses, it refuses before anything is ended. */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { ChatModel, ChatPermissionMode, ChatState, EffortId } from '@shared/domain/chat'
import { asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import type { LaunchAccounts } from '../accounts/accountService'
import {
  refuseForeignPick, refuseSurfaceChange, refuseUnenforceable, requireAgent, requireFork, requireInvestigation,
} from '../providers/capabilityRefusals'
import type { ConversationSync } from '../providers/conversationSync'
import type { ProviderRegistry } from '../providers/registry'
import type { RunningSessions } from '../providers/runningSessions'
import type { LaunchPolicy, ProviderAdapter } from '../providers/types'
import type { PtyManager } from '../pty/ptyManager'
import type { LaunchPlaybooks } from '../pty/resumeCommand'
import type { SessionResolver } from '../sessions/sessionResolver'
import type { ChatAdoptions } from './chatAdoptions'
import { accountFor, newChatModel, playbookExtra, policyOption, requireChat, startMode } from './chatLaunch'
import type { ChatManager } from './chatManager'
import { terminalsOfSession, type TerminalsOfDeps } from './liveSessions'
import { refuseElsewhere } from './openElsewhere'
import { SurfaceClaims } from './surfaceClaims'

export interface ChatStartsDeps extends TerminalsOfDeps {
  /** Built in the container with `onChange` pointing back at `ChatService.onChanged`. */
  chats: ChatManager
  pty: PtyManager
  resolver: SessionResolver
  /** Claude Code's config root, for its settings (`chatStartMode`). */
  configRoot: string
  accounts: LaunchAccounts
  /** Looked at before every start on an existing session: is it open in a program Apiary did not start? */
  running: Pick<RunningSessions, 'look'>
  /** Those whose claude is on it, by pty id (`ptysOnSession`), including a new session's `new:…` one. */
  terminalsOn: (sessionId: SessionId) => string[]
  /** Asked before every chat starts: the playbook flags, if the session's project has any. */
  playbooks: LaunchPlaybooks
  /** A fork of a restricted session: `child` is restricted as `parent` is, from its next launch on. */
  continues: (parent: SessionId, child: SessionId) => void
  /** Asked on every start, fresh or resumed: the restrictions and env a session always launches with (investigations), or null. */
  launchPolicy: (sessionId: SessionId) => Promise<LaunchPolicy | null>
  providers: Pick<ProviderRegistry, 'capabilities' | 'ofSession' | 'requireEnabled' | 'get' | 'state' | 'defaultModel' | 'defaultMode'>
  conversations: Pick<ConversationSync, 'requireFree' | 'terminalSession'>
  /** Scans new session files into the store: the row of a chat whose provider picked its id. */
  scan: () => Promise<unknown>
}

export interface ExistingChat {
  /** End the terminal it runs in first; refused there otherwise. */
  takeOver: boolean
  model?: ChatModel
  permissionMode?: ChatPermissionMode
  effort?: EffortId
  /** The window's own start. */
  person?: true
}

export interface NewChat {
  model?: ChatModel
  permissionMode?: ChatPermissionMode
  effort?: EffortId
  /** Claude when left out. */
  provider?: ProviderId
  /** An investigation: `onSessionId` hears the new id before claude launches, so the policy finds it marked. */
  investigate?: boolean
  onSessionId?: (sessionId: SessionId) => void
}

export class ChatStarts {
  /** The outside programs the person chose to open each session beside ("Open anyway"), by pid: they do not refuse them again. */
  readonly openedBeside = new Map<SessionId, ReadonlySet<number>>()
  /** The session is taken from the first moment of a start, before the manager or the pty has it. */
  readonly claims = new SurfaceClaims()
  /** Every session a chat was opened on in this run. */
  private readonly opened = new Set<SessionId>()

  constructor(private readonly deps: ChatStartsDeps, private readonly adoptions: ChatAdoptions) {}

  isOpening(sessionId: SessionId): boolean { return this.claims.isOpening(sessionId, 'chat') }

  /** A chat was started on the session in this run; one still being opened may yet be refused. */
  madeByChat(sessionId: SessionId): boolean { return this.opened.has(sessionId) }

  /** The provider to open an existing session with; refuses, before anything is ended, what cannot be opened. */
  private async openable(sessionId: SessionId): Promise<ProviderAdapter> {
    const adapter = requireAgent(this.deps.providers.ofSession(sessionId))
    this.deps.providers.requireEnabled(adapter.id)
    requireChat(adapter)
    await this.deps.conversations.requireFree(sessionId)
    await refuseUnenforceable(this.deps.providers, adapter.id, () => this.deps.launchPolicy(sessionId))
    return adapter
  }

  /**
   * Starts `sessionId` in chat mode, or returns the chat already running. A session running in a
   * terminal is refused unless `takeOver` — then that terminal's `claude` is stopped first, and
   * the chat resumes the same conversation. One open in a program Apiary does not own is refused
   * with `SessionOpenElsewhereError` before anything is stopped; `person` (the window's own start)
   * lets through those the person already chose to open it beside. Their own terminal turned into a
   * chat adds no program, so it is not refused either: a program that only has the name, and a new
   * pid each time, could keep them out for good.
   */
  async start(sessionId: SessionId, opts: ExistingChat): Promise<ChatState> {
    const existing = this.deps.chats.state(sessionId)
    if (existing !== null && existing.status !== 'exited') return existing
    return this.claims.during(sessionId, 'chat', async () => {
      const adapter = await this.openable(sessionId)
      const started = await this.startExisting(adapter, sessionId, opts)
      this.opened.add(sessionId)
      return started
    })
  }

  private async startExisting(adapter: ProviderAdapter, sessionId: SessionId, opts: ExistingChat): Promise<ChatState> {
    const { chats, pty, configRoot, providers } = this.deps
    const inTerminal = terminalsOfSession(this.deps, sessionId).length > 0
    if (inTerminal) {
      if (!opts.takeOver) throw new Error('This session is running in its terminal')
      refuseSurfaceChange(this.deps.providers, adapter.id, 'chat')
    }
    refuseForeignPick(this.deps.providers.state().providers, adapter.id, opts)
    if (opts.person !== true) await refuseElsewhere(this.deps, sessionId)
    else if (!inTerminal) await refuseElsewhere(this.deps, sessionId, this.openedBeside.get(sessionId))
    // Before a terminal is ended for the chat.
    const cwd = this.folderOf(sessionId)
    const terminals = terminalsOfSession(this.deps, sessionId)
    if (terminals.length > 0) {
      const results = await Promise.all(terminals.map((id) => pty.killAndWait(id)))
      if (results.includes('alive')) throw new Error("The session's terminal did not stop")
    }
    const permissionMode = opts.permissionMode ?? startMode(providers, adapter, configRoot, cwd)
    const extra = await playbookExtra(this.deps.providers, adapter.id, () => this.deps.playbooks.prepare(cwd, sessionId))
    const policy = await policyOption(this.deps.launchPolicy, sessionId)
    await chats.ended(sessionId)
    return chats.start(sessionId, cwd, {
      model: opts.model, permissionMode, effort: opts.effort, ...extra, ...policy,
    }, accountFor(adapter, () => this.deps.accounts.accountOf(sessionId)), adapter.id)
  }

  /** Throws when the session's folder has gone. */
  folderOf(sessionId: SessionId): string {
    const { cwd } = this.deps.resolver.requireSession(sessionId)
    if (!cwd || !existsSync(cwd)) throw new Error(`The folder for this session no longer exists: ${cwd ?? 'unknown'}`)
    return cwd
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
    refuseForeignPick(providers.state().providers, adapter.id, opts)
    const cwd = resolver.isKnownWorktree(folder) ? folder : resolver.requireFolder(folder)
    if (!existsSync(cwd)) throw new Error(`The folder no longer exists: ${cwd}`)
    // Refused before there is an id to mark: an investigation never runs unguarded.
    if (opts.investigate === true) requireInvestigation(providers, adapter.id)
    const permissionMode = opts.permissionMode ?? startMode(providers, adapter, configRoot, cwd)
    if (chat.create !== null) {
      // Its restrictions are found by a session id nobody has yet.
      if (opts.investigate === true) throw new Error(`${PROVIDERS[adapter.id].text.label} cannot run an investigation`)
      return this.create(adapter, cwd, { ...opts, model: newChatModel(providers, adapter.id, opts.model), permissionMode }, null)
    }
    const sessionId = asSessionId(randomUUID())
    this.opened.add(sessionId)
    const account = accountFor(adapter, () => accounts.defaultId())
    if (account !== null) accounts.setAccountOf(sessionId, account)
    const extra = await playbookExtra(this.deps.providers, adapter.id, () => this.deps.playbooks.prepare(cwd, sessionId))
    if (opts.investigate === true) opts.onSessionId?.(sessionId)
    const policy = await policyOption(this.deps.launchPolicy, sessionId)
    return chats.start(sessionId, cwd, {
      model: newChatModel(providers, adapter.id, opts.model), permissionMode, effort: opts.effort, fresh: true, ...extra, ...policy,
    }, account, adapter.id)
  }

  /** The one start of a chat whose agent picks the id, a fork of `parent` too. Its row is read once the agent has made it. */
  private async create(adapter: ProviderAdapter, cwd: string, opts: Pick<NewChat, 'model' | 'permissionMode' | 'effort'>, parent: SessionId | null): Promise<ChatState> {
    const { accounts, chats, launchPolicy } = this.deps
    const account = accountFor(adapter, () => (parent === null ? accounts.defaultId() : accounts.accountOf(parent)))
    const policy = parent === null ? {} : await policyOption(launchPolicy, parent)
    const { model, permissionMode, effort } = opts
    const state = await chats.create(adapter.id, cwd, { model, permissionMode, effort, ...policy, ...(parent !== null && { forkOf: parent }) }, account, (sessionId) => {
      if (account !== null) accounts.setAccountOf(sessionId, account)
      if (parent !== null && policy.policy !== undefined) this.deps.continues(parent, sessionId)
    })
    this.opened.add(state.sessionId)
    this.adoptions.add(state.sessionId)
    await this.deps.scan()
    this.adoptions.adopt()
    return state
  }

  /**
   * A chat on a fork of `parent`: `claude --resume <parent> --fork-session --session-id <new>`, which
   * replays the conversation into a new session and leaves the original, wherever it runs, untouched.
   * It runs under the parent's account and restrictions.
   */
  async startFork(parent: SessionId): Promise<ChatState> {
    const { chats, accounts, configRoot, providers } = this.deps
    const adapter = await this.openable(parent)
    requireFork(this.deps.providers, adapter.id, 'chat')
    const cwd = this.folderOf(parent)
    const permissionMode = startMode(providers, adapter, configRoot, cwd)
    if (requireChat(adapter).create !== null) return this.create(adapter, cwd, { permissionMode }, parent)
    const sessionId = asSessionId(randomUUID())
    const account = accountFor(adapter, () => accounts.accountOf(parent))
    if (account !== null) accounts.setAccountOf(sessionId, account)
    this.adoptions.add(sessionId)
    this.opened.add(sessionId)
    const policy = await policyOption(this.deps.launchPolicy, parent)
    if (policy.policy !== undefined) this.deps.continues(parent, sessionId)
    const extra = await playbookExtra(this.deps.providers, adapter.id, () => this.deps.playbooks.prepare(cwd, sessionId))
    return chats.start(sessionId, cwd, {
      permissionMode, forkOf: parent, ...extra, ...policy,
    }, account, adapter.id)
  }
}
