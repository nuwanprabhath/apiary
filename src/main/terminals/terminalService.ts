import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PtyManager } from '../pty/ptyManager'
import type { SessionResolver } from '../sessions/sessionResolver'
import type { SessionStore } from '../store/sessionStore'
import type { WorktreeResolver } from '../git/worktreeResolver'
import { buildNewSessionCommand, type LaunchPlaybooks } from '../pty/resumeCommand'
import { refuseTerminalModel, refuseUnenforceable, requireAgent, requireFork, requireTypedInput } from '../providers/capabilityRefusals'
import { promptPathEnv, type PromptPathOptions } from '../pty/promptPath'
import { forkLabel } from '@shared/forkLabel'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { sessionTitle } from '@shared/sessionTitle'
import { stripPasteControls } from '@shared/pasteSafe'
import { newPendingPtyId, shellPtyId } from '@shared/domain/ptyId'
import { asPtyId, asSessionId, type AccountId, type ProviderId, type PtyId, type SessionId } from '@shared/domain/ids'
import type { SessionStart } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import type { ConversationSync } from '../providers/conversationSync'
import type { ProviderRegistry } from '../providers/registry'
import type { LaunchPolicy, ProviderAdapter, ProviderLaunch, TerminalIntent } from '../providers/types'
import type { LaunchAccounts } from '../accounts/accountService'
import { log } from '../log/logger'
import type { NewSessionInfo } from '@shared/types'
import { refuseOverQuestion } from './openQuestion'

/** Bracketed-paste markers: a multi-line prompt sent as a paste is not submitted at its first newline. */
const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'

export interface TerminalServiceDeps {
  pty: PtyManager
  resolver: SessionResolver
  store: SessionStore
  worktrees: WorktreeResolver
  claudeBin?: string
  promptPath?: PromptPathOptions
  /** The zsh startup shim the minimal prompt needs (see pty/promptPath.ts), or none. */
  zshPromptShim?: string
  /** Every `claude` it starts runs under an account's environment. */
  accounts: LaunchAccounts
  /** Where a login session runs. */
  homeDir: string
  /** Asked before every `claude` it starts (but a login's): the playbook flags, if the project has any. */
  playbooks: LaunchPlaybooks
  /** Asked before every `claude` it resumes: what that session must always launch with (an investigation's restrictions); none when left out. */
  launchPolicy?: (sessionId: SessionId) => Promise<LaunchPolicy | null>
  /** Told when a fork of a restricted session starts: its new session id descends from the parent's. */
  forked?: (ptyId: string, parent: SessionId) => void
  providers: Pick<ProviderRegistry, 'capabilities' | 'forStart' | 'ofSession' | 'requireEnabled' | 'requireFound'>
  conversations: Pick<ConversationSync, 'terminalStarting' | 'terminalNamed' | 'requireFree' | 'markUsedInTerminal' | 'terminalSession'>
  /** Whether Settings open this agent's new sessions in the chat; never when left out. */
  opensInChat?: (provider: ProviderId) => boolean
  /** A new session started as a chat (`ChatService.startIn`). */
  startChat: (cwd: string, provider: ProviderId) => Promise<NewSessionInfo>
  /** A chat on a fork of the session (`ChatService.startFork`). */
  forkChat: (parent: SessionId) => Promise<SessionId>
  /** A chat is being opened on the session and has not started yet: a terminal would be a second surface. */
  chatOpening: (sessionId: SessionId) => boolean
}

/**
 * The pty a session's own `claude` runs under: its session id, or the `new:` pty a session started
 * from "+" is still known by in the windows (`ptyOverrides`). Anything else from a renderer is refused.
 */
function claudePtyId(sessionId: string, ptyId: PtyId | null): string {
  if (ptyId === null) return sessionId
  if (!/^new:[0-9a-f-]{36}$/i.test(ptyId)) throw new Error(`Not a new-session pty id: ${ptyId.slice(0, 60)}`)
  return ptyId
}

/**
 * Resuming, forking, starting and attaching to Claude sessions and plain shells, plus delivering a
 * composed prompt. Every attach-instead-of-spawn guard (CLAUDE.md's "never spawn over a live id")
 * and the bracketed-paste and settle-timing rules in `sendPrompt` live here; see
 * `tests/integration/appService/composer.test.ts`.
 */
const STOPPED_BEFORE_SEND = 'This session stopped before the message was sent'

export class TerminalService {
  private readonly pty: PtyManager
  private readonly resolver: SessionResolver
  private readonly store: SessionStore
  private readonly worktrees: WorktreeResolver
  private claudeBin: string | undefined
  /** The new terminal being started; the next start waits for it (`startNewSession`). */
  private newSessionTurn: Promise<unknown> = Promise.resolve()
  private promptPath: PromptPathOptions
  private readonly zshPromptShim: string | undefined
  private readonly accounts: LaunchAccounts
  private readonly homeDir: string
  private readonly playbooks: LaunchPlaybooks
  private readonly launchPolicy: (sessionId: SessionId) => Promise<LaunchPolicy | null>
  private readonly forked: ((ptyId: string, parent: SessionId) => void) | undefined
  private readonly providers: TerminalServiceDeps['providers']
  private readonly conversations: TerminalServiceDeps['conversations']
  private readonly opensInChat: NonNullable<TerminalServiceDeps['opensInChat']>
  private readonly startChat: TerminalServiceDeps['startChat']
  private readonly forkChat: TerminalServiceDeps['forkChat']
  private readonly chatOpening: TerminalServiceDeps['chatOpening']
  /** Pty id → the start under way, so two windows asking at once start one `claude`. */
  private readonly resuming = new Map<string, Promise<void>>()

  constructor(deps: TerminalServiceDeps) {
    this.playbooks = deps.playbooks
    this.launchPolicy = deps.launchPolicy ?? (() => Promise.resolve(null))
    this.forked = deps.forked
    this.providers = deps.providers
    this.conversations = deps.conversations
    this.opensInChat = deps.opensInChat ?? (() => false)
    this.startChat = deps.startChat
    this.forkChat = deps.forkChat
    this.chatOpening = deps.chatOpening
    this.accounts = deps.accounts
    this.homeDir = deps.homeDir
    this.pty = deps.pty
    this.resolver = deps.resolver
    this.store = deps.store
    this.worktrees = deps.worktrees
    this.claudeBin = deps.claudeBin
    this.promptPath = deps.promptPath ?? { enabled: false, segments: 2 }
    this.zshPromptShim = deps.zshPromptShim
  }

  /** The configured `claude`, or null for "find it on PATH" — the theme generator runs the same one. */
  getClaudeBin(): string | null {
    return this.claudeBin ?? null
  }

  setClaudeBin(path: string | null): void {
    this.claudeBin = path ?? undefined
  }

  /**
   * Changes how shells started from now on show their path. Shells already running keep the
   * environment they were spawned with — a variable cannot be pushed into a live process — so the
   * setting's help text says the change applies to new terminals.
   */
  setPromptPath(options: PromptPathOptions): void {
    log.info('prompt', 'prompt trim configured', {
      enabled: options.enabled,
      segments: options.segments,
      minimal: options.minimal ?? false,
      env: promptPathEnv(options, this.zshPromptShim ?? null),
    })
    this.promptPath = options
  }

  private env(): Record<string, string> {
    return promptPathEnv(this.promptPath, this.zshPromptShim ?? null)
  }

  /** What a `claude` under `account` runs with: the prompt settings, then the account's own folder. */
  private claudeEnv(account: AccountId): Record<string, string> {
    return { ...this.env(), ...this.accounts.launchEnv(account) }
  }

  /**
   * Switching a running session's account: the `claude` is killed and the resume command spawned on
   * the same pty id, at the size it had. The id keeps its views — `kill()` drops the old child's
   * callbacks (they check they are still the occupant), so no window is told the pty died.
   */
  async respawn(sessionId: SessionId, ptyId: PtyId | null = null): Promise<void> {
    const id = claudePtyId(sessionId, ptyId)
    const adapter = requireAgent(this.providers.ofSession(sessionId))
    const cwd = this.folderOf(sessionId)
    // Every refusal comes before the running program is killed.
    await this.refuse(adapter, sessionId)
    const account = this.accountFor(adapter, sessionId)
    await this.end(id)
    await this.startProgram(adapter, {
      id, cwd, account, intent: { kind: 'resume', sessionId }, restrict: () => this.launchPolicy(sessionId), keepSize: true,
      beforeSpawn: () => { this.conversations.markUsedInTerminal(sessionId) },
    })
  }

  /**
   * Starts a new session under `accountId` for the user to log in: `claude` asks for a login on its
   * own when the account has none. It runs in the home folder, and that folder is not made an
   * auto-import project, since nothing is meant to be written there.
   */
  login(accountId: AccountId): NewSessionInfo {
    const ptyId = newPendingPtyId(randomUUID())
    this.pty.spawn({
      id: ptyId, cwd: this.homeDir, tui: true, account: accountId,
      command: buildNewSessionCommand({ claudeBin: this.claudeBin }),
      env: this.claudeEnv(accountId),
    })
    return { ptyId, cwd: this.homeDir, label: 'Log in', provider: 'claude', sessionId: null }
  }

  /**
   * Spawns `claude --resume` in the session's recorded cwd. Terminal id is the session id.
   *
   * **An already-running pty is attached to, never replaced.** The same session can be live in two
   * windows, and each renderer calls `resume()` on its own (after a relaunch both do), so without
   * this check the second call would hit `spawn()`'s unconditional `kill()` and restart the pty
   * under the first window.
   */
  async resume(sessionId: string, ptyId: PtyId | null = null): Promise<void> {
    // A session started from "+" keeps its `new:` pty id in the windows (`ptyOverrides`), so its
    // terminal comes back under that id, or the tab shows the old, dead pty's blank screen.
    const id = claudePtyId(sessionId, ptyId)
    // A second window asking while the first's start awaits the playbooks waits for that start.
    const inFlight = this.resuming.get(id)
    if (inFlight !== undefined) return inFlight
    return this.opening(id, this.resumeOnce(sessionId, id))
  }

  private opening(id: string, start: Promise<void>): Promise<void> {
    const run = start.finally(() => { this.resuming.delete(id) })
    this.resuming.set(id, run)
    return run
  }

  /** Continues a program that suspended itself on Ctrl+Z. One without that guard is left alone: nothing waits for the signal. */
  continueSuspended(ptyId: string): void {
    const provider = this.pty.providerOf(ptyId)
    if (provider === null || this.providers.capabilities(provider).terminal?.suspendGuard === true) this.pty.resume(ptyId)
  }

  /** What is typed in the terminal and not sent; null for nothing, or for a terminal that is no agent's. */
  typedInput(ptyId: string): string | null {
    const provider = this.pty.providerOf(ptyId)
    if (provider !== null) requireTypedInput(this.providers, provider)
    return this.pty.typedInput(ptyId)
  }

  /** A terminal keyed by the session runs, or is being started. */
  holds(sessionId: SessionId): boolean {
    return this.pty.has(sessionId) || this.resuming.has(sessionId)
  }

  isOpening(sessionId: SessionId): boolean {
    return this.resuming.has(sessionId) && !this.pty.has(sessionId)
  }

  private async resumeOnce(sessionId: string, id: string): Promise<void> {
    if (this.pty.has(id)) {
      log.info('resume', 'attaching to a session that is already running', { sessionId })
      return
    }
    const sid = asSessionId(sessionId)
    const cwd = this.folderOf(sid)
    const adapter = requireAgent(this.providers.ofSession(sid))
    await this.refuse(adapter, sid)
    const account = this.accountFor(adapter, sid)
    // A new session's terminal already matched to this conversation is a second surface on it.
    for (const other of this.pty.tuiProcesses().keys()) {
      if (other !== id && this.conversations.terminalSession(asPtyId(other)) === sid) await this.end(other)
    }
    await this.startProgram(adapter, {
      id, cwd, account, intent: { kind: 'resume', sessionId: sid }, restrict: () => this.launchPolicy(sid),
      beforeSpawn: () => { this.conversations.markUsedInTerminal(sid) },
    })
  }

  private folderOf(sessionId: SessionId): string {
    const cwd = this.resolver.requireSession(sessionId).cwd
    if (!cwd || !existsSync(cwd)) throw new Error(`The folder for this session no longer exists: ${cwd ?? 'unknown'}`)
    return cwd
  }

  private accountFor(adapter: ProviderAdapter, sessionId: SessionId): AccountId | null {
    return adapter.accounts === null ? null : this.accounts.accountOf(sessionId)
  }

  private async end(ptyId: string): Promise<void> {
    if ((await this.pty.killAndWait(ptyId)) === 'alive') throw new Error("The session's terminal did not stop")
  }

  private launcherOf(adapter: ProviderAdapter): ProviderLaunch {
    if (adapter.launch === null) throw new Error(`${PROVIDERS[adapter.id].text.label} has no terminal`)
    return adapter.launch
  }

  /** `refuse`, for a caller that ends something of its own before `resume`. */
  refuseResume(sessionId: SessionId): Promise<void> {
    return this.refuse(requireAgent(this.providers.ofSession(sessionId)), sessionId)
  }

  /**
   * Why an existing session's terminal cannot be started, thrown before anything is ended for it. Whether it is open
   * outside Apiary is asked in `ChatService.resumeInTerminal`, where the person can say "Open anyway".
   */
  private async refuse(adapter: ProviderAdapter, sessionId: SessionId): Promise<void> {
    this.providers.requireEnabled(adapter.id)
    this.launcherOf(adapter)
    if (this.chatOpening(sessionId)) throw new Error("This session's chat is being opened. Try again once it has started.")
    await this.conversations.requireFree(sessionId)
    await refuseUnenforceable(this.providers, adapter.id, () => this.launchPolicy(sessionId))
  }

  /**
   * The one start of a provider's program on a new pty (a login aside): the playbook flags where it
   * has playbooks, then its restrictions, then its own command line.
   */
  private async startProgram(adapter: ProviderAdapter, start: {
    id: string
    cwd: string
    intent: TerminalIntent
    account: AccountId | null
    restrict: () => Promise<LaunchPolicy | null>
    /** A respawn keeps the size its views have. */
    keepSize?: true
    beforeSpawn?: () => void | Promise<void>
  }): Promise<void> {
    const { id, cwd, intent, account } = start
    const launcher = this.launcherOf(adapter)
    const extra = this.providers.capabilities(adapter.id).terminal?.playbooks === true ? await this.playbooks.prepare(cwd, id) : null
    const launch = await launcher.terminal({ intent, cwd, account, policy: await start.restrict(), extra })
    await start.beforeSpawn?.()
    const program = {
      id, cwd, tui: true as const,
      ...(account !== null ? { account } : {}),
      ...(start.keepSize === true ? this.pty.sizeOf(id) : {}),
      command: launch.command,
      // The shell under the program is what is left on screen when it exits, so it needs the prompt settings too.
      env: { ...this.env(), ...launch.env },
    }
    this.pty.spawn(adapter.id === 'claude' ? program : { ...program, provider: adapter.id, envRules: adapter.env })
  }

  /**
   * Spawns a plain interactive shell in the session's cwd, keyed `shell:<id>:<tabId>` — more
   * than one tab can exist per session; each is addressed by its own tabId.
   *
   * **An existing shell is attached to, never replaced.** Shell tab ids are minted per window and
   * the first is always `1`, so a second window showing the session asks for the id the first
   * is using, and `spawn()` kills whatever is under an id. A late view is caught up from a rendered
   * snapshot (see `PtyManager.snapshot`).
   */
  async openShell(sessionId: SessionId, tabId: string): Promise<void> {
    const id = shellPtyId(sessionId, tabId)
    if (this.pty.has(id)) {
      log.info('shell', 'attaching to a shell that is already running', { id })
      return
    }
    const cwd = this.resolver.resolveShellCwd({ kind: 'session', id: sessionId })
    this.pty.spawn({
      id,
      cwd,
      command: 'exec "$SHELL" -l',
      env: this.env(),
    })
  }

  /** `openShell` for a new session's pty, which has no session id yet: keyed `shell:<ptyId>:<tabId>`. */
  async openShellForPty(ptyId: PtyId, tabId: string): Promise<void> {
    const id = shellPtyId(ptyId, tabId)
    if (this.pty.has(id)) return
    const cwd = this.resolver.resolveShellCwd({ kind: 'pty', id: ptyId })
    this.pty.spawn({
      id,
      cwd,
      command: 'exec "$SHELL" -l',
      env: this.env(),
    })
  }

  /**
   * Starts a brand-new (non-`--resume`) session in a project the store already knows about.
   * `path` comes from the renderer, so it is validated against a stored project row rather than
   * trusted directly — an unknown path is rejected before it ever reaches `PtyManager`, the same
   * invariant every other path-carrying IPC call preserves.
   */
  async newSessionInProject(path: string, start?: SessionStart): Promise<NewSessionInfo> {
    const project = this.store.getProject(path)
    if (project) return this.startNewSession(project.path, start)
    // A worktree found in git or a repository heading may have no project row yet; `startNewSession` sets a flag on one.
    if (!this.resolver.isKnownWorktree(path)) this.resolver.requireFolder(path)
    const info = await this.worktrees.resolveProject(path)
    this.store.syncProject(info)
    return this.startNewSession(info.path, start)
  }

  /**
   * Starts a brand-new session in an arbitrary folder. Only safe to call with a path the main
   * process obtained itself (the native folder-picker dialog) — never with a string handed in
   * by the renderer. The folder may be entirely new to Apiary, so its project row is created
   * (or refreshed) first.
   */
  async newSessionInFolder(path: string, start?: SessionStart): Promise<NewSessionInfo> {
    if (!existsSync(path)) throw new Error(`Folder does not exist: ${path}`)
    const info = await this.worktrees.resolveProject(path)
    this.store.syncProject(info)
    return this.startNewSession(info.path, start)
  }

  /**
   * Forks a session: starts `claude --resume <id> --fork-session`, which replays the conversation
   * so far into a *new* session and leaves the original untouched.
   *
   * Routed through the `new:<uuid>` pending pty bookkeeping, not `resume()`: Claude mints the
   * fork's session id and writes the JSONL itself, so nothing can key the terminal until the
   * watcher finds it. The renderer carries the label across as a rename once the real id appears.
   * An agent that forks only in a chat answers with the fork's id, so it is named here.
   */
  async forkSession(sessionId: string): Promise<NewSessionInfo> {
    const sid = asSessionId(sessionId)
    const session = this.resolver.requireSession(sid)
    const cwd = this.folderOf(sid)
    const adapter = requireAgent(this.providers.ofSession(sid))
    const label = forkLabel(sessionTitle(session, basename(cwd) || cwd))
    const { chat, terminal } = this.providers.capabilities(adapter.id)
    if (terminal?.fork !== true && chat?.fork === true) {
      const fork = await this.forkChat(sid)
      this.store.setCustomTitle(fork, label)
      return { ptyId: newPendingPtyId(randomUUID()), cwd, label, provider: adapter.id, sessionId: fork }
    }
    requireFork(this.providers, adapter.id, 'terminal')
    this.providers.requireEnabled(adapter.id)
    await refuseUnenforceable(this.providers, adapter.id, () => this.launchPolicy(sid))
    this.store.setAutoImport(cwd, true)
    const ptyId = newPendingPtyId(randomUUID())
    this.conversations.terminalStarting(ptyId, cwd, adapter.id)
    await this.startProgram(adapter, {
      // A fork runs under its parent's account.
      id: ptyId, cwd, account: this.accountFor(adapter, sid), intent: { kind: 'fork', sessionId: sid },
      restrict: async () => {
        const policy = await this.launchPolicy(sid)
        if (policy !== null) this.forked?.(ptyId, sid)
        return policy
      },
    })
    return { ptyId, cwd, label, provider: adapter.id, sessionId: null }
  }

  /**
   * Spawns `claude` (no `--resume`) in `cwd`, keyed under a fresh `new:<uuid>` pty id (no session
   * id yet), or under its session's where Apiary names the conversation first. Also sets the project's
   * `auto_import` flag so the session the watcher discovers, and later ones in this folder, show up in the sidebar.
   */
  private startNewSession(cwd: string, asked?: SessionStart): Promise<NewSessionInfo> {
    const start = this.withSurface(asked)
    // One at a time, in the order asked: the playbook lookup before each spawn can take seconds on
    // a busy machine, and the window shows the newest pending session, so a later one must never
    // finish first.
    const turn = this.newSessionTurn.then(() => this.spawnNewSession(cwd, start))
    // A chat can take as long as its program does to answer, so it holds up none after it.
    if (start?.surface === 'chat') return turn
    this.newSessionTurn = ignoreErrorsAsync(() => turn, 'its caller hears the failure; the next start only waits for it to end')
    return turn
  }

  /** The window opens a chat over a terminal that waits for its first message. Where none does, the chat is started here. */
  private withSurface(asked?: SessionStart): SessionStart | undefined {
    if (asked?.surface !== undefined) return asked
    const adapter = this.providers.forStart(asked)
    return adapter.launch?.namesSession === true && this.opensInChat(adapter.id) ? { provider: adapter.id, surface: 'chat' } : asked
  }

  private async spawnNewSession(cwd: string, start?: SessionStart): Promise<NewSessionInfo> {
    if (!existsSync(cwd)) throw new Error(`Working directory does not exist: ${cwd}`)
    const adapter = this.providers.forStart(start)
    this.store.setAutoImport(cwd, true)
    if (start?.surface === 'chat') return this.startChat(cwd, adapter.id)
    await this.providers.requireFound(adapter.id)
    const sessionId = this.launcherOf(adapter).newSession()
    const ptyId = sessionId === null ? newPendingPtyId(randomUUID()) : asPtyId(sessionId)
    const program = { id: ptyId, cwd, account: adapter.accounts === null ? null : this.accounts.defaultId(), restrict: () => Promise.resolve(null) }
    if (sessionId === null) {
      this.conversations.terminalStarting(ptyId, cwd, adapter.id)
      await this.startProgram(adapter, { ...program, intent: { kind: 'new' } })
    } else {
      // The window opens its tab, and asks for its terminal, as soon as it is listed.
      await this.opening(ptyId, this.startProgram(adapter, {
        ...program, intent: { kind: 'new', sessionId }, beforeSpawn: () => this.conversations.terminalNamed(sessionId, cwd, adapter.id),
      }))
    }
    return { ptyId, cwd, label: basename(cwd) || cwd, provider: adapter.id, sessionId }
  }

  /**
   * Delivers a composed prompt to a session's running `claude` process.
   *
   * Wrapped in bracketed-paste markers so a multi-line message arrives as one paste; the trailing
   * carriage return is the actual "send".
   *
   * Both waits are load-bearing (measured on a real `claude`):
   *
   * - Before the paste: resuming a stopped session leaves the pty up a good second before `claude`
   *   listens, and a message written into that gap is swallowed by the line discipline (see
   *   `whenQuiet`): it sits unsent in the input box.
   * - Before the return: it only submits once the TUI has taken the paste in, which took ~20ms on
   *   an idle session and ~90ms on a busy one.
   *
   * Enter also answers a permission or question box, so the screen is read before the paste and
   * again before the return: `PromptRefusedError` when a box is open.
   */
  async sendPrompt(ptyId: string, text: string): Promise<void> {
    if (!this.pty.has(ptyId)) throw new Error('This session is not running.')
    const provider = this.pty.providerOf(ptyId)
    if (provider !== null) refuseTerminalModel(this.providers, provider, text)
    // Stripped before wrapping: an ESC[201~ in the text would end the paste early and run the rest
    // as keystrokes (pastejacking).
    const normalised = stripPasteControls(text.replace(/\r\n/g, '\n').replace(/\s+$/, ''))
    if (normalised === '') return
    await this.pty.whenQuiet(ptyId, { quietMs: 250, capMs: 20_000 })
    await refuseOverQuestion(this.pty, ptyId, false)
    const before = this.pty.outputCount(ptyId)
    if (!this.pty.write(ptyId, PASTE_START + normalised + PASTE_END)) throw new Error(STOPPED_BEFORE_SEND)
    await this.pty.whenQuiet(ptyId, { quietMs: 150, capMs: 1500, after: before })
    await refuseOverQuestion(this.pty, ptyId, true)
    if (!this.pty.write(ptyId, '\r')) throw new Error(STOPPED_BEFORE_SEND)
  }
}
