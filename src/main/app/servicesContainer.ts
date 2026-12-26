import { dirname, join } from 'node:path'
import type { ProcessIsolation } from '../exec/processIsolation'
import { AppService, DisposedFlag } from '../appService'
import { ClaudeProjectsSource, type SessionSource } from '../sources/claudeProjects'
import { SessionStore } from '../store/sessionStore'
import { PtyManager } from '../pty/ptyManager'
import type { PromptPathOptions } from '../pty/promptPath'
import { SessionResolver } from '../sessions/sessionResolver'
import { SessionCatalog } from '../sessions/sessionCatalog'
import { SessionActions } from '../sessions/sessionActions'
import { TranscriptService } from '../sessions/transcriptService'
import { forEachMessageFrom } from '../transcript/transcriptLines'
import { claudeTaskRoots } from '../sessions/backgroundTaskOutput'
import { TranscriptReader } from '../transcript/transcriptReader'
import { WorktreeResolver, createResolverExec } from '../git/worktreeResolver'
import { BranchOps, createBranchExec } from '../git/branchOps'
import { MrStatusCache, createMrExec } from '../git/mrStatusCache'
import { ForgeRefDetailsCache, createForgeExec } from '../git/forgeRefDetails'
import { GitService } from '../git/gitService'
import { SearchIndex } from '../search/searchIndex'
import { SearchClient } from '../search/searchClient'
import { SearchService } from '../search/searchService'
import { TerminalService } from '../terminals/terminalService'
import type { ActiveTabsService } from '../terminals/activeTabsService'
import { VsCodeService } from '../vscode/vscodeService'
import { ImageStore } from '../media/imageStore'
import { ChatManager } from '../chat/chatManager'
import type { ClaudeChatDeps } from '../chat/claudeChat'
import { ChatService, type ChatServiceDeps } from '../chat/chatService'
import { ClaudeOneShot } from '../claude/claudeOneShot'
import { ClaudeRuns } from '../claude/claudeRuns'
import { createKnowledge, type KnowledgeParts, type KnowledgePaths } from './knowledgeContainer'
import { PluginRegistry } from '../plugins/registry'
import { PluginService } from '../plugins/pluginService'
import { StatusBarRegistry } from '../statusBar/registry'
import type { BackgroundTask } from '@shared/backgroundTasks'
import type { ChatLifecycle } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { PluginSettingValues } from '@shared/domain/plugins'
import { opensNewInChat } from '@shared/settings/providerOptions'
import { ptysOnSession } from '../claude/trackerAccounts'
import { claudesIn } from '../claude/live/liveSessionDetector'
import { ownSessions } from '../chat/liveSessions'
import { parseProcessTable, readProcessTable } from '../exec/processTable'
import { RunningSessions } from '../providers/runningSessions'
import { type TabRegistry } from '../windows/tabRegistry'
import { WindowAttachments } from '../windows/windowAttachments'
import type { RemoteClientsFeed } from '../statusBar/remoteClients'
import { type PrivacyGate } from './privacyContainer'
import { AccountService, createAccountsStore } from '../accounts/accountService'
import { SignInTokens, type CodeCipher } from '../accounts/signInTokens'
import { createExec, type ExecFn } from '../exec/run'
import type { PlaybookLauncher } from '../playbooks/playbookLaunch'
import { builtInAgents, ownMeters, type ClaudeWorld } from './agents'
import { createMeters } from './meters'
import { createActiveTabs, createProviders, createProviderSwitch, FRESH_CHOICES, type ProviderChoices, type TestAdapters } from './providersContainer'
import { UsageFeed } from '../statusBar/claudeUsage/usageFeed'
import type { ProviderRegistry } from '../providers/registry'

/** What the session-side services are built from; optional fields default to the app's, so a test names only what it needs. */
/** What the session side needs of the playbook launch: asked before each start, told of each exit and `/clear` move. */
export type SessionPlaybooks = Pick<PlaybookLauncher, 'prepare' | 'release' | 'rekey'>

/** No playbooks: a test graph that does not build them. */
const NO_PLAYBOOKS: SessionPlaybooks = { prepare: () => Promise.resolve(null), release: () => {}, rekey: () => {} }

export interface ServicesOptions {
  configRoot: string
  /** Told each session the person removed (its auto continue is cancelled); nothing when left out. */
  onSessionRemoved?: (id: SessionId) => void
  /** The playbook launch (`app/playbooksContainer.ts`); none when left out. */
  playbooks?: SessionPlaybooks
  /** What a session always launches with (an investigation's restrictions); none when left out. */
  launchPolicy?: ChatServiceDeps['launchPolicy']
  continues?: ChatServiceDeps['continues']
  /** A fork of a restricted session started under this pty id (`TerminalService`). */
  forked?: (ptyId: string, parent: SessionId) => void
  dbPath: string
  /** Where the Claude accounts live: the list file and the folders. Default: beside the database. */
  accountsFile?: string
  accountsDir?: string
  /** Where Apiary's journals of non-Claude conversations are. Default: beside the database. */
  journalsDir?: string
  /** The provider settings and the preview flag; Claude only when left out. */
  providers?: ProviderChoices
  /** Test-only, and refused when packaged. */
  testAdapters?: TestAdapters
  /** A journal's text was rewritten or removed, after its search index was cleared: reload what shows it. */
  onTextReplaced?: (sessionId: SessionId) => void
  /** The user's home folder: where the main account's Claude JSON sits, and where a login session runs. */
  homeDir: string
  /** Test-only: the command runner and platform removing an account's Keychain item goes through. */
  accountsOutside?: { exec: ExecFn; platform: NodeJS.Platform }
  /** Seals the accounts' sign-in tokens; null (a test) refuses to store one. */
  accountsCipher?: CodeCipher | null
  /** An account was added, removed or made the default. */
  onAccountsChanged?: () => void
  /** A live session's account changed (`sessionAccountsChanged`). */
  onSessionAccountsChanged?: () => void
  /** Test-only: the sessions some other process runs, by pid, in place of the process and session file scan. */
  detectLive?: () => Promise<Map<string, number>>
  /** A scan outside a refresh pass changed who is live (the throttled follow-up): re-send the tree. */
  onLiveChanged?: () => void
  claudeBin?: string
  autoImportAll?: boolean
  /** Where images pasted into the composer are written. Defaults beside the database. */
  imagesDir?: string
  /** Where the full-text search index lives. Defaults beside the database. */
  searchDbPath?: string
  knowledge?: KnowledgePaths
  /** Whether search also looks inside conversations. */
  searchChatContent?: boolean
  searchSessionNotes?: boolean
  promptPath?: PromptPathOptions
  /** The zsh startup shim the minimal prompt needs (see pty/promptPath.ts), or none. */
  zshPromptShim?: string
  /** Which session-bar plugins are switched on, by plugin id. */
  plugins?: Record<string, boolean>
  /** Each plugin's own settings, namespaced by plugin id. */
  pluginSettings?: Record<string, PluginSettingValues>
  /** Path to the `glab` executable, for anyone whose install is not on PATH (and for tests). */
  glabPath?: string
  /** Path to the `code` CLI, resolved once at startup by `detectVsCode`. Null when none was found. */
  vsCodePath?: string | null
  /** Called when a plugin's contribution to a bar changed, so windows can re-read it. */
  onPluginsChanged?: () => void
  /** The status bar's items changed (a usage poll landed, a plugin was switched off). */
  onStatusBarChanged?: () => void
  /** Which windows show which chat, how every window hears a chat start, move, end or change activity (see `ChatService`). Defaults to no windows. */
  chat?: { attachments: WindowAttachments; announce: (change: ChatLifecycle) => void; activityChanged: () => void }
  /** The open tabs the Active section reads. Defaults to none, so a test that shows no tabs needs no registry. */
  tabs?: Pick<TabRegistry, 'list'>
  /** Test-only: starts chat processes instead of a login shell running `claude`. */
  chatSpawn?: ClaudeChatDeps['spawn']
  /** Runs each chat apart from Apiary (`exec/processIsolation.ts`); none in tests. */
  isolation?: ProcessIsolation
  /** Test-only (`APIARY_FAKE_USAGE`): the JSON the usage plugin shows instead of asking Claude Code. */
  fakeUsage?: string
  /** What the background features ask before they send anything (`privacy/privacyGate.ts`). Omitted in a test that builds no settings. */
  privacyGate?: PrivacyGate
  /** Who is connected to this machine over remote access, for the status bar; omitted where remote access does not exist. */
  remoteClients?: RemoteClientsFeed
  /** After an index pass that changed something, so a search typed mid-pass can re-query. */
  onIndexUpdated?: (sessionIds: string[]) => void
  /** Defaults to `ClaudeProjectsSource` built from `configRoot`. */
  source?: SessionSource
  /** Injectable collaborators, defaulting to the real ones. Supplied `plugins` and `statusBar` are used as-is: the built-in plugins are not registered into them. */
  deps?: {
    pty?: PtyManager
    store?: SessionStore
    plugins?: PluginRegistry
    statusBar?: StatusBarRegistry
  }
}

export interface Services {
  service: AppService
  source: SessionSource
  /** What each open tab is doing, for the Active section. */
  activeTabs: ActiveTabsService
  /** The remote server asks it where a session's folder or a mentioned file is. */
  vscode: VsCodeService
  /** The session database, shared with the account service for `session_account`. */
  store: SessionStore
  /** The Claude accounts; the terminals, the chats and the one-shot calls launch under them. */
  accounts: AccountService
  knowledge: KnowledgeParts
  configRoots: () => string[]
  providers: ProviderRegistry
  /** What the session driver creates worktrees and asks for scans through. */
  git: GitService
  catalog: SessionCatalog
  /** What the start-time resume restarts a terminal session through. */
  terminals: TerminalService
  /** A session's running background tasks, read from its file. */
  backgroundTasks: (sessionId: string) => Promise<BackgroundTask[]>
}

/** The claudes in a reading of the processes, or the ones a test names. */
function claudesRunning(fake: ServicesOptions['detectLive'], configRoots: () => string[]): ClaudeWorld['running'] {
  if (fake === undefined) return (table) => claudesIn(table, configRoots)
  return async () => [...await fake()].map(([sessionId, pid]) => ({ sessionId, pid, entrypoint: null, status: null, own: false }))
}

/** What runs, read from the processes of this computer, or from none where a test names what is live. */
function runningSessions(fake: ServicesOptions['detectLive'], pty: PtyManager, providers: ProviderRegistry, own: () => ReturnType<typeof ownSessions>): RunningSessions {
  return new RunningSessions({
    agents: () => providers.all(), ownSessions: own,
    processes: () => (fake === undefined ? readProcessTable({ shellTabs: pty.shellPids() }) : Promise.resolve(parseProcessTable(''))),
  })
}

/**
 * The reader keeps a file's line offsets and reads on from them when it grew. A journal is also
 * rewritten (`providers/journal/`), often longer, so nothing about one is carried between reads.
 */
function transcriptReader(journalsDir: string): TranscriptReader {
  return new class extends TranscriptReader {
    override indexTranscript(filePath: string): ReturnType<TranscriptReader['indexTranscript']> {
      // <journals>/<provider>/<folder slug>/<id>.jsonl
      const journal = dirname(dirname(dirname(filePath))) === journalsDir
      return journal ? new TranscriptReader().indexTranscript(filePath) : super.indexTranscript(filePath)
    }
  }()
}

function searchService(options: ServicesOptions, store: SessionStore, disposed: DisposedFlag): SearchService {
  const searchDbPath = options.searchDbPath ?? join(dirname(options.dbPath), 'search.db')
  return new SearchService({
    store,
    createIndex: () => new SearchIndex(searchDbPath),
    createClient: () => new SearchClient(searchDbPath),
    searchChatContent: options.searchChatContent,
    searchSessionNotes: options.searchSessionNotes,
    onIndexUpdated: options.onIndexUpdated,
    isDisposed: () => disposed.disposed,
  })
}

/**
 * Builds the session-side services and wires them together. Nothing starts here, so a test builds
 * the graph around a temp directory with `createServices({ configRoot, dbPath })`.
 */
export function createServices(options: ServicesOptions): Services {
  const source = options.source ?? new ClaudeProjectsSource(options.configRoot)
  const pty = options.deps?.pty ?? new PtyManager()
  const store = options.deps?.store ?? new SessionStore(options.dbPath)
  const disposed = new DisposedFlag()
  const dataDir = dirname(options.dbPath)
  const resolver = new SessionResolver({ store, pty })
  const worktrees = new WorktreeResolver({ exec: createResolverExec() })
  const vscode = new VsCodeService({ resolver, vsCodePath: options.vsCodePath ?? null, homeDir: options.homeDir })
  const images = new ImageStore({ dir: options.imagesDir ?? join(dataDir, 'pasted-images') })
  const search = searchService(options, store, disposed)
  const homeDir = options.homeDir
  const accounts = new AccountService({
    mainRoot: options.configRoot, accountsDir: options.accountsDir ?? join(dataDir, 'accounts'), homeDir,
    store: createAccountsStore(options.accountsFile ?? join(dataDir, 'accounts.json')),
    sessions: { get: (id) => store.getSessionAccount(id), set: (id, accountId) => { store.setSessionAccount(id, accountId) } },
    ...(options.accountsOutside ?? { exec: createExec({ scope: 'accounts' }), platform: process.platform }),
    signIn: new SignInTokens(options.accountsCipher ?? null),
  })
  accounts.onChanged(() => { options.onAccountsChanged?.() })
  const configRoots = (): string[] => [options.configRoot, ...accounts.list().accounts.map((a) => accounts.configRootFor(a.id))]
  const playbooks = options.playbooks ?? NO_PLAYBOOKS
  const launchPolicy = options.launchPolicy ?? (() => Promise.resolve(null))
  const journalsDir = options.journalsDir ?? join(dataDir, 'journals')
  const choices = options.providers ?? FRESH_CHOICES
  const claudeRuns = new ClaudeRuns()
  const oneShot = (): ClaudeOneShot => new ClaudeOneShot({ claudeBin: () => terminals.getClaudeBin(), runs: claudeRuns })
  const usage = new UsageFeed()
  const { registry: providers, conversations, onStateChanged } = createProviders({
    choices, store, journalsDir, isolation: options.isolation ?? null,
    agents: builtInAgents({
      source, accounts, configRoot: options.configRoot, usage, oneShot, bin: () => terminals.getClaudeBin(), endRuns: () => claudeRuns.close(),
      spawn: options.chatSpawn, configRootFor: (account) => accounts.configRootFor(account), running: claudesRunning(options.detectLive, configRoots),
    }),
    textReplaced: async (id) => { await search.forget(id); options.onTextReplaced?.(id) },
    world: { pty, chat: () => chat, terminals: () => terminals, added: () => catalog.refresh() },
    testAdapters: options.testAdapters,
  })
  const running = runningSessions(options.detectLive, pty, providers, () => ownSessions({ pty, chats, conversations }))
  // A terminal's token goes when its process does; a respawned id was prepared again before it started.
  pty.onExit((id) => { playbooks.release(id) })
  const terminals = new TerminalService({
    pty, resolver, store, worktrees, accounts, homeDir, playbooks, launchPolicy,
    providers, conversations, opensInChat: (provider) => opensNewInChat(choices.settings(), provider), startChat: (cwd, provider) => chat.startIn(cwd, provider), forkChat: async (parent) => (await chat.startFork(parent)).sessionId, chatOpening: (id) => chat.isOpening(id),
    ...(options.forked !== undefined ? { forked: options.forked } : {}),
    claudeBin: options.claudeBin,
    promptPath: options.promptPath,
    zshPromptShim: options.zshPromptShim,
  })
  const catalog = new SessionCatalog({
    store, sources: providers.all().flatMap((a) => a.source ?? []), worktrees,
    detectLive: () => running.shown(),
    onLiveChanged: options.onLiveChanged,
    autoImportAll: options.autoImportAll,
    isDisposed: () => disposed.disposed,
    updateSearchIndex: (scope) => search.update(scope),
    afterRefresh: () => { chat.adoptSessions(); providerSwitch.applyTitles() },
  })
  const git = new GitService({
    resolver,
    glabPath: options.glabPath,
    branchOps: new BranchOps({ exec: createBranchExec() }),
    mrStatus: new MrStatusCache({ exec: createMrExec() }),
    forgeRefs: new ForgeRefDetailsCache({ exec: createForgeExec(), ...(options.glabPath !== undefined ? { glabPath: options.glabPath } : {}) }),
    refreshProject: (cwd) => catalog.refreshProject(cwd),
    startSessionIn: (folder, start) => terminals.newSessionInFolder(folder, start),
  })
  const actions = new SessionActions({ store, source, providers, resolver, running, search, pty, worktrees, trimJournal: (id) => conversations.trim(id), keptBy: (id, anyway) => chat.keptBy(id, anyway), journalsDir, forgetDerived: async (id) => { options.onSessionRemoved?.(id); chats.drop(id); await search.forget(id); knowledge.store.forget(id) } })
  const transcripts = new TranscriptService({
    resolver, store, reader: transcriptReader(journalsDir), readFrom: forEachMessageFrom, taskOutputRoots: claudeTaskRoots(source.watchDir),
  })
  const chats: ChatManager = new ChatManager({
    chatOf: (id) => providers.get(id).chat,
    accounts,
    onChange: (state) => { chat.onChanged(state) },
  })
  const chat: ChatService = new ChatService({
    chats, pty, resolver, store, terminals, transcripts, accounts, providers, conversations, aside: oneShot,
    sessionAccountsChanged: () => { options.onSessionAccountsChanged?.() },
    terminalsOn: (sessionId) => ptysOnSession(pty, options.configRoot, accounts, sessionId),
    attachments: options.chat?.attachments ?? new WindowAttachments(() => null),
    announce: options.chat?.announce ?? (() => {}),
    activityChanged: options.chat?.activityChanged ?? (() => {}),
    playbooks,
    running, scan: () => catalog.refresh(),
    launchPolicy, continues: options.continues ?? (() => {}),
  })
  chat.onState((state) => {
    if (state.previousSessionId !== null) playbooks.rekey(state.previousSessionId, state.sessionId)
    // A late exit of a chat already started again (an account switch) leaves the new one's token alone.
    if (state.status === 'exited' && !chats.has(state.sessionId)) playbooks.release(state.sessionId)
  })
  const plugins = new PluginService({
    plugins: options.deps?.plugins ?? new PluginRegistry({ onChanged: () => options.onPluginsChanged?.() }),
    statusBar: options.deps?.statusBar ?? new StatusBarRegistry({ onChanged: () => options.onStatusBarChanged?.() }),
    resolver,
    git,
    ...(options.deps?.plugins === undefined && options.deps?.statusBar === undefined
      ? {
        builtins: {
          enabled: options.plugins,
          settings: options.pluginSettings,
          glabPath: options.glabPath,
          privacyGate: options.privacyGate, remoteClients: options.remoteClients,
          meters: createMeters({
            registry: providers, onChoicesChanged: choices.onSettingsChanged, gate: options.privacyGate,
            own: ownMeters({
              configRoot: options.configRoot, accounts, feed: usage, fakeUsage: options.fakeUsage, program: { bin: () => terminals.getClaudeBin(), searchPath: choices.searchPath, folder: join(dataDir, 'claude-usage') },
            }, { registry: providers, onStateChanged }),
          }),
        },
      }
      : {}),
  })
  const activeTabs = createActiveTabs({ tabs: options.tabs, pty, chats: chat, transcripts, store, conversations })
  const providerSwitch = createProviderSwitch({ registry: providers, store, chat, pty, terminals, accounts, usage, linked: options.onIndexUpdated, conversations })
  const service = new AppService({
    pty, store, git, vscode, images, search, terminals, catalog, actions, transcripts, chat, plugins, disposed, providers, conversations, providerSwitch, usage,
  })
  const knowledge = createKnowledge({ ...options.knowledge, dataDir, store, search, accounts, claudeBin: () => terminals.getClaudeBin(), privacyGate: options.privacyGate, backgroundTasks: (id) => transcripts.backgroundTaskList(id), project: (path) => worktrees.resolveProject(path) })
  return { service, source, activeTabs, vscode, store, accounts, configRoots, providers, knowledge, git, catalog, terminals, backgroundTasks: (id: string) => transcripts.backgroundTaskList(id) }
}
