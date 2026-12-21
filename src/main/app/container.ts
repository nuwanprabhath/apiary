import { webContents } from 'electron'
import { safeStorageCipher } from '../remote/safeStorageCipher'
import { type AppService } from '../appService'
import { PtyManager, type LinkHelper } from '../pty/ptyManager'
import { createMemory, type MemoryParts } from './memoryContainer'
import { SessionWatcher } from '../sessions/sessionWatcher'
import { type ActiveTabsService } from '../terminals/activeTabsService'
import type { ContinuityService } from '../continuity/continuityService'
import { createContinuity } from './continuityContainer'
import { type ChatService } from '../chat/chatService'
import { ClaudeOneShot } from '../claude/claudeOneShot'
import { type KnowledgeParts } from './knowledgeContainer'
import { type PluginService } from '../plugins/pluginService'
import { asSessionId } from '@shared/domain/ids'
import { treeChangeOfPaths } from '@shared/domain/session'
import { fireAndForget } from '../log/fireAndForget'
import { closeGraceMs } from '../windows/closeGrace'
import type { IpcState } from '../ipc/ipcState'
import { SettingsService } from '../settings/settingsService'
import { createSessionLayoutStore, type SessionLayoutStore } from '../windows/sessionLayoutStore'
import { createLayoutFlushCoordinator, type LayoutFlushCoordinator } from '../windows/layoutFlushCoordinator'
import { TabRegistry } from '../windows/tabRegistry'
import { WindowManager } from '../windows/windowManager'
import { ThemeStore, DEFAULT_THEME_ID } from '../theme/themeStore'
import { ThemeGenerator } from '../theme/themeGenerator'
import { PetStore } from '../pets/petStore'
import { PetService } from '../pets/petService'
import { PetPlacement } from '../pets/petPlacement'
import { petWindowing } from '../pets/petWindows'
import { createUpdater } from '../update/createUpdater'
import type { UpdateService } from '../update/updateService'
import { broadcast } from '../windows/broadcast'
import { WindowAttachments } from '../windows/windowAttachments'
import type { PairingStore } from '../remote/pairingStore'
import type { RemoteServer } from '../remote/remoteServer'
import type { RemoteWindows } from '../remote/remoteWindows'
import type { RemoteClientService } from '../remote/remoteClientService'
import type { HostDirectory } from '../remote/hostDirectory'
import { createRemoteConnecting, createRemoteServing, realConnectingOutside } from './remoteContainer'
import { createDriving } from './drivingContainer'
import { createNodeProbe, createResidents } from './residentsContainer'
import { createAppPrivacy,  type PrivacyParts } from './privacyContainer'
import { withPrivacyTargets } from './privacyTargetsContainer'
import { createAppSlack } from './slackContainer'
import { autoContinueSlot, createAutoContinue, createSchedules, osJobsWanted, type ScheduleParts } from './scheduleContainer'
import type { ProactiveControlParts } from './proactiveControl'
import { createProactive, createProactiveRuntime, wireInvestigations, type ProactiveParts, type ProactiveRuntime } from './proactiveContainer'
import { frontSessionOf, investigationStarter, lateProactive } from './proactiveStarts'
import { scanHistory, withoutResidentSessions } from '../proactive/historyScan'
import { createEscalations } from './escalationsContainer'
import { createPlaybooks, type PlaybooksParts } from './playbooksContainer'
import type { SessionStore } from '../store/sessionStore'
import { ptysOnSession } from '../claude/trackerAccounts'
import type { VirtualContentsRegistry } from '../remote/virtualContents'
import { IPC } from '@shared/api'
import type { RuntimeEnv } from './env'
import { SpellingService } from '../spelling/spellingService'
import { FolderBrowser } from '../folders/folderBrowser'
import { LibraryStateService } from '../library/libraryStateService'
import { type AccountService } from '../accounts/accountService'
import type { ContainerPaths } from './containerPaths'
import { createServices } from './servicesContainer'
import { createIpcState } from './ipcStateContainer'

/**
 * The composition root: every long-lived main-process object and what it is built from.
 *
 * Construction only: nothing here opens a window, starts a timer, refreshes, registers a handler
 * or touches `electron`'s `app`. What needs Electron is resolved by `index.ts` and passed in,
 * which lets a unit test build the whole graph. (`SettingsService`'s constructor does read and
 * migrate `settings.json`.) `registerIpc`, starting the updater and status bar, and shutdown
 * ordering stay in `index.ts`.
 */
export interface ContainerInputs {
  /** Resolved by `index.ts` (`detectVsCode` or the test override); null when VS Code was not found. */
  vsCodePath: string | null
  /** `writeZshShim(...)`'s result — a file write, so done by the caller. */
  zshPromptShim: string
  /** `writeLinkHelper(...)`'s script and this run's token (`$BROWSER` in every pty): a file write, so done by the caller. */
  linkHelper: LinkHelper
  /** The directory `index.ts` resolves its own files from, handed to `WindowManager`. */
  dirname: string
  /** `process.platform === 'darwin'`-style gate for reading the Keychain — never for a test fixture. */
  statusBarKeychain: boolean
  /** `hasDeveloperIdSignature()` on a packaged macOS build, else false — an async `codesign`, so asked by the caller. */
  macSigned: boolean
  /** Read lazily by `WindowManager` (the quit-deferral is installed after the container exists). */
  isQuitting: () => boolean
  /** Remote access (`remote/remoteServer.ts`): the home directory holding `.apiary/remote.sock`, this machine's name and the app version. */
  homeDir: string
  host: string
  appVersion: string
  resourcesDir: string
}

export interface Container {
  paths: ContainerPaths
  settingsService: SettingsService
  sessionLayoutStore: SessionLayoutStore
  layoutFlushCoordinator: LayoutFlushCoordinator
  tabRegistry: TabRegistry
  windowManager: WindowManager
  service: AppService
  /** A session's title for a menu line (File → Reopen Closed Window); null for an unknown id. */
  sessionTitle: (sessionId: string) => string | null
  /** Chat mode and the plugins, which their handlers take directly rather than through `service`. */
  chat: ChatService
  plugins: PluginService
  /** Spell checking service for all windows. */
  spelling: SpellingService
  /** The folder browser a remote window uses in place of the native picker. */
  folderBrowser: FolderBrowser
  /** What the IPC handlers share between channels (`registerIpc` takes it). */
  ipcState: IpcState
  /** New session files appear without a restart; `index.ts` starts it before the first refresh. */
  sessionWatcher: SessionWatcher
  updater: UpdateService | null
  themeStore: ThemeStore
  themeGenerator: ThemeGenerator
  petStore: PetStore
  petService: PetService
  petPlacement: PetPlacement
  /** What each open tab is doing, for the Active section (`activeTabs`). */
  activeTabs: ActiveTabsService
  /** The work machine's end of remote access; `index.ts` starts and stops it with the setting. */
  remoteServer: RemoteServer
  /** The work machine's pairing code (`remote-pairing.json`). */
  remotePairing: PairingStore
  virtualContents: VirtualContentsRegistry
  /** The home machine's side: which windows show a work machine, and where their calls go. */
  remoteWindows: RemoteWindows
  /** The home machine's end of remote access: ssh, the forwarded socket and the remote windows. */
  remoteClient: RemoteClientService
  hostDirectory: HostDirectory
  /** The sessions library's arrangement and reading preferences, mirrored to remote windows. */
  library: LibraryStateService
  knowledge: KnowledgeParts
  accounts: AccountService
  /** The privacy gate and the service behind the privacy IPC. */
  privacy: PrivacyParts
  /** The resident agents; `index.ts` starts them once windows can hear them, and disposes of them on quit. */
  residents: ReturnType<typeof createResidents>
  /** Scheduled messages, session driving and Slack: `index.ts` starts them once windows can hear them. */
  schedules: ScheduleParts
  driving: ReturnType<typeof createDriving>
  /** The work log kept across an update, and the start-time resume (`continuityContainer.ts`). */
  continuity: ContinuityService
  /** Playbooks (`playbooksContainer.ts`). */
  playbooks: PlaybooksParts
  slack: ReturnType<typeof createAppSlack>
  /** Proactive Regent's offers, goals and activity (`proactiveContainer.ts`). */
  proactive: ProactiveParts
  /** What runs while proactive mode is on (`backgroundWork.ts` starts it). */
  proactiveRuntime: ProactiveRuntime
  /** Every long-lived child in a scope of its own, and the memory watch (`memoryContainer.ts`). */
  memory: MemoryParts
}

export function createContainer(env: RuntimeEnv, paths: ContainerPaths, inputs: ContainerInputs): Container {
  const sessionLayoutStore = createSessionLayoutStore(paths.sessionLayoutFile)
  const layoutFlushCoordinator = createLayoutFlushCoordinator()
  const tabRegistry = new TabRegistry()
  const settingsService = new SettingsService(paths.settingsFile)
  const windowManager = new WindowManager({
    settingsService, sessionLayoutStore, tabRegistry, headless: env.headless,
    dirname: inputs.dirname, rendererUrl: env.rendererUrl, isQuitting: inputs.isQuitting,
    ...(env.windowChrome !== undefined ? { chromeOverride: env.windowChrome } : {}),
    ...(env.rendererSeams !== undefined ? { rendererSeams: env.rendererSeams } : {}),
    ...(env.closeGraceMs !== undefined ? { closeGraceMs: env.closeGraceMs } : {}),
  })
  const settings = settingsService.get()
  const { privacy, usageConsent } = createAppPrivacy(settingsService)
  const privacyGate = privacy.gate
  const fakeLive = env.fakeLive
  const { virtualContents, remotePairing, remoteServer, useVsCode } = createRemoteServing({
    homeDir: inputs.homeDir, host: inputs.host, appVersion: inputs.appVersion, pairingFile: paths.remotePairingFile,
    settings: settingsService, layouts: () => sessionLayoutStore.snapshot().windows, openWindows: () => windowManager.openNumbers(),
  })
  const memory = createMemory()
  // Regent and the session driver are built below; escalations only reach them once a session calls the tool.
  const escalations = createEscalations({ paths, titleOf: (id) => sessionTitleFrom(store)(id), residents: () => residents, send: (id, text) => driving.send(asSessionId(id), text) })
  // Before the services, which ask it at every claude start; a new session's terminal is found by its pid file.
  const playbooks = createPlaybooks({
    paths, version: inputs.appVersion, escalate: escalations.escalate, keysOn: (sessionId) => ptysOnSession(service.pty, paths.configRoot, accounts, sessionId),
    cwdOf: (sessionId) => store.getSession(sessionId)?.cwd ?? null, drivenByRegent: (sessionId) => driving.watched().some((id) => id === sessionId) })
  // Built below, once the history scan's inputs exist; the services only ask it when a claude starts.
  const later = lateProactive()
  const autoSlot = autoContinueSlot()
  const { service, source, activeTabs, vscode, accounts, knowledge, store, git, catalog, terminals, backgroundTasks } = createServices({
    onSessionRemoved: autoSlot.sessionRemoved,
    remoteClients: remoteServer, configRoot: paths.configRoot, playbooks: playbooks.launch,
    launchPolicy: (sessionId) => later.investigations().launchPolicy(sessionId), forked: (pty, parent) => later.investigations().noteFork(pty, parent), dbPath: paths.dbPath, claudeBin: settings.claudeBin ?? undefined,
    accountsFile: paths.accountsFile, accountsDir: paths.accountsDir, accountsCipher: safeStorageCipher(), homeDir: inputs.homeDir, knowledge: paths,
    onAccountsChanged: () => { broadcast(IPC.accountsChanged, accounts.list()) },
    onSessionAccountsChanged: () => { broadcast(IPC.sessionAccountsChanged, service.chat.liveSessionAccounts()) },
    autoImportAll: settings.autoImportAll, searchChatContent: settings.searchChatContent, searchSessionNotes: settings.searchSessionNotes,
    promptPath: { enabled: settings.terminalShortenPath, segments: settings.terminalPathSegments, minimal: settings.terminalMinimalPrompt },
    zshPromptShim: inputs.zshPromptShim, deps: { pty: new PtyManager(undefined, inputs.linkHelper, memory.isolation) }, isolation: memory.isolation,
    plugins: settings.plugins,
    pluginSettings: settings.pluginSettings,
    // Test-only, like APIARY_FAKE_LIVE: points the merge-request plugin at a stand-in `glab`.
    glabPath: env.glabPath === '' ? undefined : env.glabPath,
    vsCodePath: inputs.vsCodePath, onPluginsChanged: () => { broadcast(IPC.pluginsChanged) }, onStatusBarChanged: () => { broadcast(IPC.statusBarChanged) },
    tabs: tabRegistry,
    chat: {
      attachments: new WindowAttachments((id) => webContents.fromId(id) ?? virtualContents.get(id)),
      announce: (change) => { broadcast(IPC.chatLifecycle, change) }, activityChanged: () => { broadcast(IPC.activeTabsChanged) },
    },
    statusBarKeychain: inputs.statusBarKeychain, fakeUsage: env.fakeUsage,
    claudeUsageConsent: usageConsent, privacyGate,
    persistPluginEnabled: (pluginId, enabled) => { settingsService.patch({ plugins: { ...settingsService.get().plugins, [pluginId]: enabled } }) },
    onIndexUpdated: () => { broadcast(IPC.treeChanged, { sessions: null }) }, onLiveChanged: () => { broadcast(IPC.treeChanged, { sessions: null }) },
    detectLive: fakeLive !== undefined && fakeLive !== '' ? async () => new Map([[fakeLive, 4242]]) : undefined,
  })
  const sessionWatcher = watchSessions(source.watchDir, service, autoSlot.filesChanged)
  const ipcState = createIpcState({
    pty: service.pty, configRoot: paths.configRoot, tabRegistry, virtualContents, accounts,
    openDetachedWindow: (tab, at) => windowManager.create({ detach: tab, at }),
    windowNumberFor: (id) => windowManager.windowNumberFor(id),
  })
  useVsCode(vscode, service.pty)
  const { remoteWindows, hostDirectory, remoteClient } = createRemoteConnecting({
    homeDir: inputs.homeDir, host: inputs.host, appVersion: inputs.appVersion, vsCodePath: inputs.vsCodePath,
    sshConfig: env.sshConfig, tailscalePath: env.tailscalePath, hostsFile: paths.remoteHostsFile, pairingCodesFile: paths.remotePairingCodesFile, windowManager,
  }, realConnectingOutside(inputs.host))
  const updater = createUpdater(settingsService, env, inputs.macSigned, (from, to) => { continuity.markUpdateRestart(from, to) })
  // One runner per kind of call, over whichever `claude` is configured at the time it runs.
  const makeRunner = (): ClaudeOneShot => new ClaudeOneShot({ claudeBin: () => service.claudeBin, env: () => accounts.defaultEnv() })
  const themeGenerator = new ThemeGenerator({ runner: makeRunner() })
  // APIARY_DEFAULT_THEME=original is test-only: the E2E suite is written against that look.
  const themeStore = new ThemeStore(paths.themesFile, env.defaultThemeOriginal ? null : DEFAULT_THEME_ID)
  const petStore = new PetStore(paths.petsFile)
  const petsChanged = (): void => { broadcast(IPC.petsChanged, petService.state()) }
  const petService: PetService = new PetService({ store: petStore, makeRunner, onChanged: petsChanged })
  const petPlacement = new PetPlacement({
    store: petStore,
    ...petWindowing(windowManager, ipcState.tabMover),
    arrive: (arrival) => { petService.arrive(arrival) },
    changed: petsChanged,
    graceMs: env.closeGraceMs ?? closeGraceMs(process.platform),
  })
  windowManager.onWindowClosed((number, quitting) => { petPlacement.windowClosed(number, { quitting }) })
  const spelling = new SpellingService({ privacyGate })
  const folderBrowser = new FolderBrowser({ home: inputs.homeDir })
  const library = createLibraryState(paths, settingsService)
  const proactiveSlot: { control: ProactiveControlParts | null; agentEnv: () => Promise<Record<string, string>> } = { control: null, agentEnv: () => Promise.resolve({}) }
  const node = createNodeProbe()
  const residents = createResidents({
    // The runtime is built below; a tool runs only once the app has started, after it.
    node, escalations, proactive: () => proactiveSlot.control, ciJobs: () => proactiveRuntime.ciJobs, agentEnv: () => proactiveSlot.agentEnv(),
    settingsService, paths, store, accounts, knowledge, tabRegistry, service, ipcState, windowManager, virtualContents,
    version: inputs.appVersion, resourcesDir: inputs.resourcesDir, privacyGate, isolation: memory.isolation,
  })
  const proactive = createProactive({
    paths, settings: settingsService, resourcesDir: inputs.resourcesDir, node,
    ...proactiveHistory({ runner: makeRunner(), allows: () => privacyGate.allows('backgroundDigest'), store, residentsDir: paths.residentsDir, knowledge: knowledge.service, env: () => accounts.defaultEnv() }),
  })
  later.set(proactive)
  proactiveSlot.agentEnv = () => proactive.agentToken.env()
  const { nudged } = wireInvestigations({ investigations: proactive.investigations, chat: service.chat, tracker: ipcState.sessionTracker, store, library })
  const driving = createDriving({ store, chat: service.chat, git, catalog, tabMover: ipcState.tabMover, virtualContents, nudged, sendPrompt: (ptyId, text) => service.sendPrompt(ptyId, text), pty: service.pty })
  const schedules = createSchedules({
    paths, os: osJobsWanted(env) ? { homeDir: inputs.homeDir } : null, store, accounts, chat: service.chat, service,
    model: env.scheduleModel, isRestricted: (id) => proactive.investigations.isInvestigation(id),
  })
  autoSlot.attach(createAutoContinue({ schedules: schedules.service, settings: settingsService, library }))
  const slack = createAppSlack(paths, env, privacyGate)
  const proactiveRuntime = createProactiveRuntime(proactive, {
    ...(env.proactiveTickMs === undefined ? {} : { tickMs: env.proactiveTickMs }), settings: settingsService, privacyGate, residents, setControl: (c) => { proactiveSlot.control = c }, driver: driving, bridge: slack, chat: service.chat, sessions: store,
    investigations: investigationStarter(driving, proactive.investigations),
    frontSession: () => frontSessionOf(ipcState.tabMover, windowManager, sessionLayoutStore),
    usagePercent: () => service.plugins.usage.fiveHourPercent(accounts.defaultId()), glabPath: env.glabPath === '' ? undefined : env.glabPath,
  })
  const continuity = createContinuity({
    paths, version: inputs.appVersion, settings: settingsService, pty: service.pty, store, terminals, chat: service.chat, backgroundTasks, residents: () => residents,
  })
  return withPrivacyTargets({
    paths, settingsService, sessionLayoutStore, layoutFlushCoordinator, tabRegistry, windowManager, service,
    chat: service.chat, plugins: service.plugins, spelling, folderBrowser, ipcState, sessionWatcher, updater,
    themeStore, themeGenerator, petStore, petService, petPlacement, activeTabs, remoteServer, remotePairing,
    virtualContents, remoteWindows, remoteClient, hostDirectory, library, accounts, knowledge, privacy,
    residents, driving, schedules, slack, proactive, proactiveRuntime, memory, playbooks, escalations, continuity,
    sessionTitle: sessionTitleFrom(store),
  }, store)
}

/** The watcher over Claude's session files: each change refreshes the tree and is read for a usage-limit hit. */
function watchSessions(dir: string, service: { refresh(o: { paths: string[] }): Promise<unknown> }, filesChanged: (paths: string[]) => void): SessionWatcher {
  return new SessionWatcher({
    dir,
    onChange: (changed) => {
      // A background task starting or finishing writes the session file while its terminal may be quiet.
      broadcast(IPC.activeTabsChanged)
      filesChanged(changed)
      fireAndForget(service.refresh({ paths: changed }).then(() => { broadcast(IPC.treeChanged, treeChangeOfPaths(changed)) }), 'watcher')
    },
  })
}

/** A session's title for a menu line: its own, else its first prompt; null for an unknown id. */
function sessionTitleFrom(store: SessionStore): (sessionId: string) => string | null {
  return (sessionId) => {
    const found = store.getSession(sessionId)
    return found === null ? null : found.title ?? found.firstPrompt ?? null
  }
}

/** The library state, seeded once from what an older settings file held for its keys; every change reaches every window. */
function createLibraryState(paths: ContainerPaths, settingsService: SettingsService): LibraryStateService {
  return new LibraryStateService({
    file: paths.libraryStateFile, moved: settingsService.movedToLibrary(), onChanged: (snapshot) => { broadcast(IPC.libraryStateChanged, snapshot) },
  })
}

type HistoryDeps = Parameters<typeof scanHistory>[0]

/** The "Learn from my history" scan's wiring: one runner, so Cancel stops the call in flight. */
function proactiveHistory(o: {
  runner: HistoryDeps['runner'] & { cancel(): void }
  allows: () => boolean
  store: Pick<SessionStore, 'visibleSessions'>
  residentsDir: string
  knowledge: HistoryDeps['knowledge']
  env: () => HistoryDeps['env']
}): Pick<Parameters<typeof createProactive>[0], 'history' | 'cancelHistory'> {
  return {
    history: (cancelled) => scanHistory({
      cancelled,
      allows: o.allows,
      sessions: async () => (await withoutResidentSessions(o.store.visibleSessions(), o.residentsDir))
        .map((s) => ({ sessionId: s.sessionId, lastActive: s.lastActiveAtMs ?? s.fileMtimeMs })),
      knowledge: o.knowledge, runner: o.runner, env: o.env(), model: 'haiku',
    }),
    cancelHistory: () => { o.runner.cancel() },
  }
}
