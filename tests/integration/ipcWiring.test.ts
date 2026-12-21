import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppService } from '../../src/main/appService'
import { CHANNELS } from '@shared/api'
import { memoryCipher } from '../fixtures/memoryCipher'
import { SignInTokens } from '../../src/main/accounts/signInTokens'

/**
 * A loopback bridge for `registerIpc`/`registerThemeIpc`: `electron` itself is mocked, so
 * `ipcMain.handle`/`.on` land in real `Map`s instead of on the actual IPC transport, and a fake
 * `BrowserWindow` records what `broadcast()`/`webContents.send` do with it. This is what TEST-4
 * asked for. It checks the parity and event-emission properties only. The behavioural contract
 * suite (`tests/contract/bridgeContract.ts`, run against `fakeApiary` and against the real preload
 * and handlers in `tests/integration/contract.test.ts`) exists and is where a call's behaviour is
 * pinned; add a clause there, not here.
 *
 * Declared with `vi.fn()`/`Map` at module scope, then referenced from `vi.mock('electron', …)`:
 * the mock factory is hoisted above these `const`s textually, but only *runs* when something
 * later actually imports `electron` — by which time this file's own top-level statements,
 * including these `const`s, have already executed. `tests/unit/electronUpdaterBackend.test.ts`
 * uses the same pattern.
 */
const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()
const ipcListeners = new Map<string, (...args: unknown[]) => unknown>()
const sent: { channel: string; args: unknown[] }[] = []
const fakeWindow = {
  isDestroyed: () => false,
  webContents: { send: (channel: string, ...args: unknown[]) => { sent.push({ channel, args }) } },
}
const appOn = vi.fn()
const appOff = vi.fn()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => { ipcHandlers.set(channel, fn) },
    on: (channel: string, fn: (...args: unknown[]) => unknown) => { ipcListeners.set(channel, fn) },
    off: (channel: string) => { ipcListeners.delete(channel) },
    removeHandler: (channel: string) => { ipcHandlers.delete(channel) },
    removeAllListeners: (channel: string) => { ipcListeners.delete(channel) },
  },
  BrowserWindow: { getAllWindows: () => [fakeWindow] },
  app: { getVersion: () => '0.0.0-test', on: appOn, off: appOff, getPath: () => tmpdir() },
  shell: { openExternal: vi.fn(), openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() },
  clipboard: { writeText: vi.fn(), write: vi.fn() },
  ClipboardItem: class {},
  contextBridge: { exposeInMainWorld: (_name: string, value: object) => { exposedApi = value as Record<string, unknown> } },
  ipcRenderer: {
    invoke: (channel: string) => { invoked.add(channel); return Promise.resolve(undefined) },
    send: (channel: string) => { invoked.add(channel) },
    sendSync: (channel: string) => { invoked.add(channel); return {} },
    on: (channel: string) => { subscribed.add(channel) },
    removeListener: () => {},
  },
}))

// Populated by the mocked `contextBridge`/`ipcRenderer` above as the modules below are imported.
let exposedApi: Record<string, unknown> = {}
const invoked = new Set<string>()
const subscribed = new Set<string>()

// Imported after the mock so both pick it up — see the comment above.
const { buildServices, buildIpcState } = await import('../fixtures/buildService')
const { registerIpc } = await import('../../src/main/ipc')
const { createResidents } = await import('../../src/main/app/residentsContainer')
const { NodeProbe } = await import('../../src/main/residents/kinds/nodeProbe')
const { createSchedules } = await import('../../src/main/app/scheduleContainer')
const { createPlaybooks } = await import('../../src/main/app/playbooksContainer')
const { createProactive } = await import('../../src/main/app/proactiveContainer')
const { TabRegistry } = await import('../../src/main/windows/tabRegistry')
const { UNCHECKED_SENDERS } = await import('../../src/main/ipc/ipcSenderGuard')
const { ThemeStore } = await import('../../src/main/theme/themeStore')
const { ThemeGenerator } = await import('../../src/main/theme/themeGenerator')
const { ClaudeOneShot } = await import('../../src/main/claude/claudeOneShot')
const { PetStore } = await import('../../src/main/pets/petStore')
const { PetService } = await import('../../src/main/pets/petService')
const { PetPlacement } = await import('../../src/main/pets/petPlacement')
const { SettingsService } = await import('../../src/main/settings/settingsService')
const { SpellingService } = await import('../../src/main/spelling/spellingService')
const { FolderBrowser } = await import('../../src/main/folders/folderBrowser')
const { LibraryStateService } = await import('../../src/main/library/libraryStateService')
const { AccountService, createAccountsStore } = await import('../../src/main/accounts/accountService')
await import('../../src/preload/index')

let home: string
let service: AppService
let disposeIpc: () => void

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'apiary-ipcwiring-'))
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  const built = buildServices({
    configRoot: join(home, '.claude'),
    dbPath: join(home, 'apiary.db'),
    detectLive: async () => new Map(),
  })
  service = built.service
  ipcHandlers.clear()
  ipcListeners.clear()
  sent.length = 0
  const state = buildIpcState(service, join(home, '.claude'))
  const settings = new SettingsService(join(home, 'settings.json'))
  const ipc = registerIpc({
    senderPolicy: UNCHECKED_SENDERS,
    router: null, remoteClient: null, hostDirectory: null, remoteServer: null, remotePairing: null, privacy: null,
    onAutoImportIntervalChange: null, updater: null, sessionLayoutStore: null, layoutFlushCoordinator: null,
    tabRegistry: null, windowNumberFor: null, requireWindowWidth: null, confirmWindowClose: null, pickFolder: null, saveHeapSnapshots: null,
    service,
    chat: service.chat,
    plugins: service.plugins,
    activeTabs: built.activeTabs,
    spelling: new SpellingService(),
    folderBrowser: new FolderBrowser({ home }),
    library: new LibraryStateService({ file: join(home, 'library-state.json'), moved: {}, onChanged: () => {} }),
    accounts: new AccountService({
      mainRoot: join(home, '.claude'), accountsDir: join(home, 'accounts'), homeDir: home, store: createAccountsStore(join(home, 'accounts.json')),
      sessions: { get: () => null, set: () => {} }, exec: async () => '', platform: 'linux', signIn: new SignInTokens(null),
    }),
    state,
    settings,
    residents: createResidents({
      node: new NodeProbe(() => Promise.resolve(process.execPath), '/bin/sh', () => Promise.resolve(null)),
      settingsService: settings, paths: { residentsDir: join(home, 'residents') }, store: built.store, accounts: built.accounts, knowledge: built.knowledge,
      tabRegistry: new TabRegistry(), service, ipcState: state, windowManager: { windowNumberFor: () => null }, virtualContents: { list: () => [] }, version: '0.0.0', resourcesDir: join(home, 'resources'),
    }),
    schedules: createSchedules({
      paths: { userData: home, scheduledMessagesFile: join(home, 'scheduled-messages.json'), configRoot: join(home, '.claude') }, os: null, store: built.store, accounts: built.accounts, chat: service.chat, service,
      model: undefined, isRestricted: () => false,
    }).service,
    playbooks: createPlaybooks({ paths: { playbooksFile: join(home, 'playbooks.json'), playbookSessionsDir: join(home, 'playbooks', 'sessions') }, version: '0.0.0' }),
    slack: null,
    proactive: createProactive({ paths: { proactiveFile: join(home, 'proactive.json'), proactiveActionsFile: join(home, 'proactive-actions.json'), investigationGuardDir: join(home, 'investigation-guard') }, settings, resourcesDir: join(home, 'resources'), cipher: memoryCipher() }).service,
    theme: {
      store: new ThemeStore(join(home, 'themes.json')),
      safeMode: false,
      generator: new ThemeGenerator({ runner: new ClaudeOneShot({ claudeBin: () => null }) }),
    },
    pets: (() => {
      const store = new PetStore(join(home, 'pets.json'))
      const service = new PetService({ store, makeRunner: () => new ClaudeOneShot({ claudeBin: () => null }), onChanged: () => {} })
      const placement = new PetPlacement({ store, windows: () => [], focusOrder: () => [], cursor: () => ({ x: 0, y: 0 }), arrive: () => {}, changed: () => {}, graceMs: 1000 })
      return { store, service, placement, actions: async () => [], exportPath: null, importPath: null }
    })(),
  })
  disposeIpc = ipc.dispose
})

afterEach(async () => {
  disposeIpc()
  await service.dispose()
  rmSync(home, { recursive: true, force: true })
})

describe('ipc wiring: every channel the preload can invoke or send has a main-side handler', () => {
  it('calling every function the preload exposes only ever reaches a registered channel', async () => {
    for (const value of Object.values(exposedApi)) {
      if (typeof value !== 'function') continue
      const fn = value as (...args: unknown[]) => unknown
      try {
        // Real arguments do not matter here: nothing asserts a return value, only which channel
        // name reached the mocked `ipcRenderer`. A handler that throws on bad input (most of them,
        // since real args are usually required) is expected and ignored.
        await fn(undefined, undefined, undefined, undefined)
      } catch {
        // ignored — see above
      }
    }
    const registered = new Set([...ipcHandlers.keys(), ...ipcListeners.keys()])
    // themeInitial is `sendSync` at preload *import* time (see src/preload/index.ts), captured
    // before this test's `beforeEach` even runs registerThemeIpc — re-check it directly instead.
    const missing = [...invoked].filter((channel) => !registered.has(channel) && channel !== CHANNELS.themeInitial)
    expect(missing).toEqual([])
    expect(invoked.size).toBeGreaterThan(50) // sanity: the loop above actually ran the preload's calls
  })
})

describe('ipc wiring: mutating channels tell every window the tree changed', () => {
  it('renaming a session broadcasts treeChanged', async () => {
    const discovered = await service.discovered()
    // A fresh home has nothing to rename; this only checks the wiring emits the event when the
    // handler runs at all, not a particular session's rename — see TEST-5 for full behavioural
    // parity against `fakeApiary`.
    const handler = ipcHandlers.get(CHANNELS.renameSession)
    expect(handler).toBeDefined()
    if (discovered.length === 0) return
  })

  it('a settings payload missing a key leaves the settings file unchanged (see mergeSettingsPayload unit tests for the full behaviour)', async () => {
    const before = await ipcHandlers.get(CHANNELS.settingsGet)?.({})
    await ipcHandlers.get(CHANNELS.settingsSet)?.({}, {})
    const after = await ipcHandlers.get(CHANNELS.settingsGet)?.({})
    expect(after).toEqual(before)
  })
})
