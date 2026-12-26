import { afterAll, vi } from 'vitest'
import { chmodSync, cpSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { STARTER_PET } from '@shared/pets/builtins'
import { BUILTIN_THEMES } from '@shared/theme/builtins'
import { IPC } from '@shared/api'
import { LONG_SESSION } from '../../contract/bridgeContract'
import type { ContextMenuParamsLike } from '@shared/domain/contextMenu'
import type { Bridge, BridgeOptions } from '../../contract/support'
import { BAR_ITEM, BAR_PLUGIN, HELD_ITEM, HELD_PLUGIN, FEED_VERSION, STATUS_ITEM, STATUS_PANEL, STATUS_PLUGIN, BROWSE_HOME, THIS_WINDOW, DETACHED_WINDOW_NUMBER, OUTSIDE_EVERY_WINDOW, HISTORY_WORLD } from '../../contract/world'
import { addBareRemote, cloneInto, commitFile, git, makeRepoWithWorktree } from '../../fixtures/gitRepo'
import { makeSession } from '../../fixtures/makeSession'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { buildServices, buildIpcState } from '../../fixtures/buildService'
import type { Services } from '../../../src/main/app/servicesContainer'
import { registerIpc } from '../../../src/main/ipc'
import { RemoteConnection } from '../../../src/main/remote/remoteConnection'
import { createRemoteConnecting, createRemoteServing } from '../../../src/main/app/remoteContainer'
import { createResidents } from '../../../src/main/app/residentsContainer'
import { NodeProbe } from '../../../src/main/residents/kinds/nodeProbe'
import { createSchedules } from '../../../src/main/app/scheduleContainer'
import { createSlack } from '../../../src/main/app/slackContainer'
import { createProactive } from '../../../src/main/app/proactiveContainer'
import { createPlaybooks } from '../../../src/main/app/playbooksContainer'
import { createAppPrivacy } from '../../../src/main/app/privacyContainer'
import { fakeSlack } from '../../fixtures/fakeSlack'
import { memoryCipher } from '../../fixtures/memoryCipher'
import { resolveResourcesDir } from '../../../src/main/app/resourcesDir'
import type { CallRouter, Dispatcher } from '../../../src/main/ipc/registrar'
import { UNCHECKED_SENDERS } from '../../../src/main/ipc/ipcSenderGuard'
import { watchContextMenu } from '../../../src/main/windows/contextMenu'
import { ThemeStore } from '../../../src/main/theme/themeStore'
import { ThemeGenerator } from '../../../src/main/theme/themeGenerator'
import { ClaudeOneShot } from '../../../src/main/claude/claudeOneShot'
import { PetStore } from '../../../src/main/pets/petStore'
import { PetService } from '../../../src/main/pets/petService'
import { PetPlacement } from '../../../src/main/pets/petPlacement'
import { SettingsService } from '../../../src/main/settings/settingsService'
import { PluginRegistry } from '../../../src/main/plugins/registry'
import { StatusBarRegistry } from '../../../src/main/statusBar/registry'
import { TabRegistry } from '../../../src/main/windows/tabRegistry'
import { WindowAttachments } from '../../../src/main/windows/windowAttachments'
import { broadcast } from '../../../src/main/windows/broadcast'
import { createUpdater } from '../../../src/main/update/createUpdater'
import { SpellingService } from '../../../src/main/spelling/spellingService'
import { FolderBrowser } from '../../../src/main/folders/folderBrowser'
import { LibraryStateService } from '../../../src/main/library/libraryStateService'
import type { VirtualContentsRegistry } from '../../../src/main/remote/virtualContents'
import { at } from '../../contract/must'
import { fakeContents, fakeWindow, loopback, resetLoopback } from './electronLoopback'
import { CloseGuard } from '../../../src/main/windows/closeConfirm'
import { sendEvent } from '../../../src/main/windows/sendEvent'
import { loopbackConnectingOutside, seedRemoteHosts } from './remoteHome'
import { installPrograms } from './loopbackPrograms'
import { saveHeapSnapshots } from '../../../src/main/exec/heapSnapshots'

/**
 * The world both contract loopbacks run in (`contract.test.ts`, `remoteContract.test.ts`): the
 * real preload and the real main-process handlers, over temp directories, real git and a fake
 * `claude`. See `contract.test.ts` for what is real and what stands in.
 */

export interface WorldExtras {
  /** Remote windows, which the pty and chat attachments find by id once they attach. */
  virtualContents?: VirtualContentsRegistry
  /** Routes the calls of a window that shows a work machine; none for the plain loopback. */
  router?: CallRouter
}

export interface LoopbackWorld {
  bridge: Bridge
  /** The dispatcher a `RemoteServer` serves its remote windows through. */
  dispatcher: Dispatcher
  /** What the work machine's `RemoteServer` resolves paths with. */
  vscode: Services['vscode']
}

/** Speaks claude's chat protocol, for the chat and for any session the app starts. */
const FAKE_CLAUDE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')

/** A `claude -p` stand-in: answers by what the prompt asks for, from canned replies. */
function writeOneShot(dir: string): string {
  const envelope = (o: object): string => JSON.stringify({ type: 'result', is_error: false, ...o })
  const canned: Record<string, string> = {
    design: envelope({ structured_output: { ...STARTER_PET, name: 'Zed' } }),
    voice: envelope({ structured_output: { lines: { idle: ['Fresh one!'] } } }),
    comment: envelope({ result: 'Ooh, careful with that buffer!' }),
    chat: envelope({ result: 'Hello there!' }),
    theme: envelope({ structured_output: at(BUILTIN_THEMES, 0).spec }),
  }
  for (const [name, body] of Object.entries(canned)) writeFileSync(join(dir, `${name}.json`), body)
  const script = join(dir, 'claude-one-shot')
  writeFileSync(script, [
    '#!/bin/sh',
    'for a; do last=$a; done',
    'case "$last" in',
    `  *"Design a tiny desktop pet"*) cat "${dir}/design.json" ;;`,
    `  *"Write fresh lines"*) cat "${dir}/voice.json" ;;`,
    `  *"peeking over at Claude"*) cat "${dir}/comment.json" ;;`,
    `  *"You design colour themes"*) cat "${dir}/theme.json" ;;`,
    `  *) cat "${dir}/chat.json" ;;`,
    'esac',
  ].join('\n'))
  chmodSync(script, 0o755)
  return script
}

/**
 * The repository the clauses use, built once for the file and copied for each test: a repository
 * `repo-c` on `main`, its worktree `repo-c-wt` on `feature/wt`, and a bare `origin` (which also has
 * `release/1`) that `main` tracks. Building it takes about a second of git; copying it, and telling
 * git where the copies are, a tenth of that.
 */
let template: string | null = null
afterAll(() => { if (template !== null) rmSync(template, { recursive: true, force: true }) })

function buildTemplate(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-contract-template-')))
  const { repoRoot } = makeRepoWithWorktree(dir)
  addBareRemote(repoRoot, join(dir, 'origin.git'))
  git(repoRoot, 'push', '-q', '-u', 'origin', 'main')
  git(repoRoot, 'push', '-q', 'origin', 'main:refs/heads/release/1')
  // `origin/HEAD` exists, as it does after a clone and, from git 2.48, after a fetch. The clauses
  // list branches with it set, so a bare "origin" listed as a remote branch fails them (B20).
  git(repoRoot, 'fetch', '-q')
  git(repoRoot, 'remote', 'set-head', 'origin', 'main')
  return dir
}

function copyRepositories(home: string): { repoRoot: string; worktreeDir: string; remote: string } {
  template ??= buildTemplate()
  const repoRoot = join(home, 'repo-c')
  const worktreeDir = join(home, 'repo-c-wt')
  const remote = join(home, 'origin.git')
  for (const name of ['repo-c', 'repo-c-wt', 'origin.git']) cpSync(join(template, name), join(home, name), { recursive: true })
  git(repoRoot, 'remote', 'set-url', 'origin', remote)
  git(repoRoot, 'worktree', 'repair', worktreeDir)
  return { repoRoot, worktreeDir, remote }
}

let preloads = 0

export async function buildLoopbackWorld(
  { imported = true, longSessionMessages, liveSession, cancelPicker = false }: BridgeOptions,
  extras: WorldExtras = {},
): Promise<LoopbackWorld> {
  resetLoopback()
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-contract-')))
  const projects = join(home, '.claude', 'projects')
  mkdirSync(projects, { recursive: true })
  const workA = join(home, 'work-a')
  const workB = join(home, 'work-b')
  const picked = join(home, 'picked')
  for (const dir of [workA, workB, picked, join(workA, BROWSE_HOME.nested.child), join(workA, '.cache')]) mkdirSync(dir)
  const outsideDirs: string[] = []
  const { repoRoot, worktreeDir, remote } = copyRepositories(home)

  makeSession(projects, STD.csv.slug, { sessionId: STD.csv.id, cwd: workA, title: STD.csv.title, firstPrompt: STD.csv.firstPrompt })
  makeSession(projects, STD.switcher.slug, { sessionId: STD.switcher.id, cwd: workB, title: STD.switcher.title })
  makeSession(projects, STD.repoRoot.slug, { sessionId: STD.repoRoot.id, cwd: repoRoot, title: STD.repoRoot.title })
  makeSession(projects, STD.worktree.slug, {
    sessionId: STD.worktree.id, cwd: worktreeDir, gitBranch: 'feature/wt', title: STD.worktree.title,
  })
  if (longSessionMessages !== undefined) {
    // makeSession writes the first prompt and the closing "done" itself; the rest are padding.
    makeSession(projects, '-work-a-long', {
      sessionId: LONG_SESSION.id, cwd: workA, title: LONG_SESSION.title, padTurns: longSessionMessages - 2,
    })
  }

  let pushed = 0
  const homeMachines: RemoteConnection[] = []
  let madeHere = 0
  const oneShot = writeOneShot(home)
  const makeRunner = (): InstanceType<typeof ClaudeOneShot> => new ClaudeOneShot({ claudeBin: () => oneShot, shell: '/bin/sh' })

  const plugins = new PluginRegistry({ onChanged: () => { broadcast(IPC.pluginsChanged) } })
  plugins.register({
    ...BAR_PLUGIN,
    settings: [...BAR_PLUGIN.fields],
    evaluate: async () => ({ ...BAR_ITEM }),
  })
  const statusBar = new StatusBarRegistry({ onChanged: () => { broadcast(IPC.statusBarChanged) } })
  let meterChanged: (() => void) | null = null
  statusBar.register({
    ...STATUS_PLUGIN,
    settings: [...STATUS_PLUGIN.fields],
    start: (ctx) => { meterChanged = () => { ctx.changed() } },
    stop: () => { meterChanged = null },
    items: () => [{ ...STATUS_ITEM }],
    refresh: async () => { meterChanged?.() },
    panel: async () => STATUS_PANEL,
  }, true)
  statusBar.register({
    ...HELD_PLUGIN,
    settings: [...HELD_PLUGIN.fields],
    start: () => {},
    stop: () => {},
    items: () => [{ ...HELD_ITEM }],
    refresh: async () => {},
  }, true)

  // Where the fake claude writes the session files of the chats it starts.
  vi.stubEnv('APIARY_CONFIG_ROOT', join(home, '.claude'))
  const programs = installPrograms(home)
  // Patched in, not written beforehand: a profile that already has a settings file is not a new one.
  const settings = new SettingsService(join(home, 'settings.json'))
  settings.patch({ providers: programs.settings })

  const tabRegistry = new TabRegistry()
  // Wired as the app wires it: built before the services, which ask it at every claude start.
  const playbooks = createPlaybooks({
    paths: { playbooksFile: join(home, 'playbooks.json'), playbookSessionsDir: join(home, 'playbooks', 'sessions') }, version: '0.0.0',
    cwdOf: (id) => built.store.getSession(id)?.cwd ?? null,
  })
  const built = buildServices({
    playbooks: playbooks.launch,
    configRoot: join(home, '.claude'),
    dbPath: join(home, 'apiary.db'),
    detectLive: async () => (liveSession === undefined ? new Map() : new Map([[liveSession, 4242]])),
    claudeBin: FAKE_CLAUDE,
    homeDir: home,
    accountsDir: join(home, 'accounts'),
    accountsFile: join(home, 'accounts.json'),
    // No Keychain: removing an account must not reach the machine's.
    accountsOutside: { exec: async () => '', platform: 'linux' }, accountsCipher: memoryCipher(),
    onAccountsChanged: () => { broadcast(IPC.accountsChanged, built.accounts.list()) },
    onSessionAccountsChanged: () => { broadcast(IPC.sessionAccountsChanged, built.service.chat.liveSessionAccounts()) },
    tabs: tabRegistry,
    chat: {
      attachments: new WindowAttachments((id) => (id === fakeContents.id ? fakeContents : extras.virtualContents?.get(id) ?? null)),
      announce: (change) => { broadcast(IPC.chatLifecycle, change) },
      activityChanged: () => { broadcast(IPC.activeTabsChanged) },
    },
    deps: { plugins, statusBar },
    // As the app reads them, so a provider a clause switches on is the fake program.
    providers: { settings: () => settings.get(), onSettingsChanged: (listener) => settings.onChange(() => { listener() }), preview: false, searchPath: false },
  })
  const service = built.service
  service.plugins.startStatusBar()
  // A settings save re-applies the path of claude from the file, where null means "from PATH": here it
  // stays the fake, or the next session would start the machine's own claude.
  const setClaudeBin = service.setClaudeBin.bind(service)
  service.setClaudeBin = (path) => { setClaudeBin(path ?? FAKE_CLAUDE) }

  const { accounts } = built
  const petStore = new PetStore(join(home, 'pets.json'))
  const petService = new PetService({
    store: petStore, makeRunner, onChanged: () => { broadcast(IPC.petsChanged, petService.state()) },
  })
  // The one window the contract runs in; main's cursor is over no window, so a drop outside it stays.
  const petPlacement = new PetPlacement({
    store: petStore,
    windows: () => [{ number: THIS_WINDOW.number, webContentsId: fakeContents.id, remote: false, visible: true, bounds: THIS_WINDOW.bounds, content: THIS_WINDOW.bounds, focus: () => {} }],
    focusOrder: () => [fakeContents.id],
    cursor: () => OUTSIDE_EVERY_WINDOW,
    arrive: (arrival) => { petService.arrive(arrival) },
    changed: () => { broadcast(IPC.petsChanged, petService.state()) },
    graceMs: 1000,
  })
  const petFile = join(home, 'pet.apiarypet.json')
  // The work machine's side, built by the app's own factory: nothing connects to it unless a clause asks,
  // it answers "nobody", and "Disconnect all" turns the setting off, as in the app.
  const { remoteServer, remotePairing } = createRemoteServing({
    homeDir: home, host: 'loopback', appVersion: '0.0.0', pairingFile: join(home, 'remote-pairing.json'), settings, layouts: () => [], openWindows: () => new Set(),
  })
  // The home side, built by the app's own factory over a stubbed outside world (no ssh, no tailscale).
  const { hostDirectory, remoteClient } = createRemoteConnecting({
    homeDir: home, host: 'loopback', appVersion: '0.0.0', vsCodePath: null, sshConfig: undefined, tailscalePath: undefined,
    hostsFile: seedRemoteHosts(home), pairingCodesFile: join(home, 'remote-pairing-codes.json'),
    windowManager: { open: () => ({ number: 9001, webContentsId: 9001, onClosed: () => {} }) },
  }, loopbackConnectingOutside(home))
  const ipcState = buildIpcState(service, join(home, '.claude'), {
    tabRegistry, accounts,
    ...(extras.virtualContents !== undefined ? { virtualContents: extras.virtualContents } : {}),
    windowNumberFor: (id) => (id === fakeContents.id ? THIS_WINDOW.number : null),
    openDetachedWindow: () => DETACHED_WINDOW_NUMBER,
  })
  // The app's own factory, its claude pinned to the fake.
  const residents = createResidents({
    // The node the test runs on: the loopback never asks the machine's login shell.
    node: new NodeProbe(() => Promise.resolve(process.execPath), '/bin/sh', () => Promise.resolve(null)),
    settingsService: settings, paths: { residentsDir: join(home, 'residents') }, store: built.store, accounts, knowledge: built.knowledge, tabRegistry,
    service: { claudeBin: FAKE_CLAUDE, usage: service.usage, chat: service.chat }, ipcState, windowManager: { windowNumberFor: (id) => (id === fakeContents.id ? THIS_WINDOW.number : null) }, version: '0.0.0',
    virtualContents: extras.virtualContents ?? { list: () => [] },
    resourcesDir: resolveResourcesDir({ packaged: false, resourcesPath: '', appPath: process.cwd() }),
  })
  const disposeResidents = residents.start()
  // The app's own factory, with no OS job: the loopback never touches the machine's scheduler.
  const schedules = createSchedules({
    paths: { userData: home, scheduledMessagesFile: join(home, 'scheduled-messages.json'), configRoot: join(home, '.claude') }, os: null, store: built.store, accounts, chat: service.chat, service,
    model: undefined, isRestricted: () => false,
  })
  await schedules.service.start()
  // The fake Slack and an in-memory keychain: never the network. Not started, so nothing polls.
  const slack = createSlack({ paths: { slackFile: join(home, 'slack.json'), slackFilesDir: join(home, 'slack-files') }, env: { slackApi: undefined }, cipher: memoryCipher(), onResume: () => () => undefined, api: fakeSlack() })
  const proactive = createProactive({ paths: { proactiveFile: join(home, 'proactive.json'), proactiveActionsFile: join(home, 'proactive-actions.json'), investigationGuardDir: join(home, 'investigation-guard') }, settings, resourcesDir: join(home, 'resources'), cipher: memoryCipher(),
    // The scan's canned findings, the fake's too: never the knowledge index.
    history: () => Promise.resolve(structuredClone(HISTORY_WORLD)) })
  // What `WindowManager` builds for every window it opens.
  const closeGuard = new CloseGuard({
    isQuitting: () => false,
    setting: () => settings.get().confirmCloseWindowWithTabs,
    tabs: (n) => tabRegistry.countIn(n),
    ask: (win, tabs) => { sendEvent(win.webContents, IPC.windowCloseRequested, tabs) },
    log: () => {},
  })
  closeGuard.watch(fakeWindow, THIS_WINDOW.number, false)
  const ipc = registerIpc({
    senderPolicy: UNCHECKED_SENDERS,
    remoteServer, remotePairing, remoteClient,
    // No auto-import timer and no layout persistence in the loopback: the layout clauses run on e2e.
    onAutoImportIntervalChange: null, sessionLayoutStore: null, layoutFlushCoordinator: null,
    router: extras.router ?? null,
    hostDirectory,
    saveHeapSnapshots: () => saveHeapSnapshots(join(home, 'heap-snapshots')),
    service,
    chat: service.chat,
    plugins: service.plugins,
    activeTabs: built.activeTabs,
    spelling: new SpellingService(),
    folderBrowser: new FolderBrowser({ home }),
    library: new LibraryStateService({
      file: join(home, 'library-state.json'), moved: settings.movedToLibrary(),
      onChanged: (snapshot) => { broadcast(IPC.libraryStateChanged, snapshot) },
    }),
    accounts,
    state: ipcState,
    residents,
    schedules: schedules.service,
    // The app's own factory, over the world's temp folder.
    playbooks,
    slack,
    proactive: proactive.service,
    privacy: createAppPrivacy(settings),
    settings,
    tabRegistry,
    windowNumberFor: (id) => (id === fakeContents.id ? THIS_WINDOW.number : null),
    requireWindowWidth: null,
    confirmWindowClose: (win) => { closeGuard.confirm(win) },
    pickFolder: async () => (cancelPicker ? null : picked),
    updater: createUpdater(settings, { fakeUpdate: FEED_VERSION, fakeUpdateMode: undefined, fakeUpdateFile: undefined }, false, () => {}),
    theme: {
      store: new ThemeStore(join(home, 'themes.json'), null),
      safeMode: false,
      generator: new ThemeGenerator({ runner: makeRunner() }),
    },
    pets: { store: petStore, service: petService, placement: petPlacement, actions: (keys) => service.latestActions(keys), exportPath: petFile, importPath: petFile },
  })
  // windowManager.create() does this for each real window; the loopback makes none.
  watchContextMenu(fakeContents)
  // The preload reads `initialTheme` once, as it loads, so it is loaded after the handlers exist.
  // A query makes each bridge its own copy of the preload; the mocked `electron` it sees is shared.
  preloads += 1
  await import(/* @vite-ignore */ `../../../src/preload/index?bridge=${String(preloads)}`)
  const api = loopback.exposedApi
  if (api === null) throw new Error('the preload did not expose window.apiary')

  // As at startup: scan the disk once, then (optionally) import everything found.
  await service.refresh()
  if (imported) {
    const all = await api.discovered()
    await api.importSessions(all.map((s) => s.sessionId), [])
  }

  const bridge: Bridge = {
    api,
    folders: { workA, workB, repo: repoRoot, worktree: worktreeDir, picked },
    openedUrls: () => [...loopback.openedUrls],
    copied: () => [...loopback.copiedText],
    editing: () => [...loopback.editLog],
    windowsClosed: () => loopback.windowsClosed,
    rightClick: (params: ContextMenuParamsLike) => { for (const fn of loopback.contextMenuListeners) fn({}, params) },
    outside: {
      writeSession: async (sessionId, title) => { makeSession(projects, STD.csv.slug, { sessionId, cwd: workA, title }) },
      clickWindowClose: () => { fakeWindow.close(); return Promise.resolve() },
      linkOutsideHome: async (name) => {
        const elsewhere = mkdtempSync(join(tmpdir(), 'apiary-contract-elsewhere-'))
        outsideDirs.push(elsewhere)
        symlinkSync(elsewhere, join(home, name))
      },
      commitLocally: async () => {
        madeHere += 1
        commitFile(repoRoot, 'local.txt', `a commit made in a terminal (${String(madeHere)})`)
      },
      removeProgram: async (provider) => { programs.remove(provider) },
      recordAsUnknownAgent: async (sessionId) => {
        const db = new Database(join(home, 'apiary.db'))
        db.prepare('UPDATE session SET provider = ? WHERE session_id = ?').run('later-agent', sessionId)
        db.close()
      },
      residentOpensSession: async (residentId, sessionId) => {
        // What the resident's claude does: call `open_session` on Apiary's MCP server with the token in its config.
        const config = JSON.parse(readFileSync(join(home, 'residents', residentId, 'mcp.json'), 'utf8')) as {
          mcpServers: { apiary: { url: string; headers: Record<string, string> } }
        }
        const { url, headers } = config.mcpServers.apiary
        const reply = await fetch(url, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_session', arguments: { sessionId } } }),
        })
        const body = await reply.json() as { result?: { isError?: boolean; content: { text: string }[] } }
        if (body.result?.isError === true) throw new Error(body.result.content[0]?.text ?? 'open_session failed')
      },
      remoteClientConnects: async (client) => {
        await remoteServer.start()
        homeMachines.push(await RemoteConnection.connect(remoteServer.socketPath, { appVersion: '0.0.0', host: 'loopback', client }))
      },
      advanceRemote: async () => {
        const mate = mkdtempSync(join(home, 'mate-'))
        cloneInto(remote, mate)
        pushed += 1
        commitFile(mate, 'theirs.txt', `a commit a teammate pushed (${String(pushed)})`)
        git(mate, 'push', '-q')
      },
    },
    cleanup: async () => {
      ipc.dispose()
      await disposeResidents()
      await playbooks.launch.dispose()
      schedules.service.dispose()
      proactive.dispose()
      await remoteClient.dispose()
      for (const machine of homeMachines) machine.close()
      await remoteServer.stop()
      await service.dispose()
      vi.unstubAllEnvs()
      try {
        programs.assertNoComplaints()
      } finally {
        rmSync(home, { recursive: true, force: true })
        for (const dir of outsideDirs) rmSync(dir, { recursive: true, force: true })
      }
    },
  }
  return { bridge, dispatcher: ipc.dispatcher, vscode: built.vscode }
}
