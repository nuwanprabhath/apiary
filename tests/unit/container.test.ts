import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryCipher } from '../fixtures/memoryCipher'

vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.0', isPackaged: false, getPath: () => tmpdir() },
  BrowserWindow: class {},
  screen: {},
  shell: {},
  ipcMain: {},
}))
vi.mock('electron-updater', () => ({
  default: {
    autoUpdater: {
      get autoDownload() { return true }, set autoDownload(_v: boolean) {},
      set autoInstallOnAppQuit(_v: boolean) {},
      set logger(_v: unknown) {},
      set allowPrerelease(_v: boolean) {},
      checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(),
      on: () => {}, off: () => {},
    },
  },
}))

const { createContainer } = await import('../../src/main/app/container')
const { containerPaths } = await import('../../src/main/app/containerPaths')
const { parseRuntimeEnv } = await import('../../src/main/app/env')

let dir: string | null = null
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = null
})

describe('containerPaths', () => {
  it('prefers the test overrides and otherwise puts every file beside userData', () => {
    const env = parseRuntimeEnv({ APIARY_CONFIG_ROOT: '/fixture/.claude' }, [], false)
    const p = containerPaths(env, '/u', () => '/real/.claude')
    expect(p).toEqual({
      configRoot: '/fixture/.claude',
      dbPath: '/u/apiary.db',
      settingsFile: '/u/settings.json',
      sessionLayoutFile: '/u/session-layout.json',
      themesFile: '/u/themes.json',
      petsFile: '/u/pets.json',
      remoteHostsFile: '/u/remote-hosts.json',
      remotePairingFile: '/u/remote-pairing.json',
      remotePairingCodesFile: '/u/remote-pairing-codes.json',
      libraryStateFile: '/u/library-state.json',
      accountsFile: '/u/accounts.json',
      accountsDir: '/u/accounts',
      journalsDir: '/u/journals',
      knowledgeDbPath: '/u/knowledge.db',
      residentsDir: '/u/residents',
      userData: '/u',
      scheduledMessagesFile: '/u/scheduled-messages.json',
      slackFile: '/u/slack.json',
      proactiveFile: '/u/proactive.json',
      proactiveActionsFile: '/u/proactive-actions.json',
      investigationGuardDir: '/u/investigation-guard',
      slackFilesDir: '/u/slack-files',
      playbooksFile: '/u/playbooks.json',
      playbookSessionsDir: '/u/playbooks/sessions',
      escalationsFile: '/u/escalations.json',
      regentSessionsFile: '/u/regent-sessions.json',
      heapSnapshotsDir: '/u/heap-snapshots',
      workLogFile: '/u/interrupted-work.json',
      restartReasonFile: '/u/restart-reason.json',
    })
    const real = containerPaths(parseRuntimeEnv({}, [], false), '/u', () => '/real/.claude')
    expect(real.configRoot).toBe('/real/.claude')
  })
})

describe('createContainer', () => {
  it('builds the whole graph without opening a window, a timer or a refresh', async () => {
    dir = mkdtempSync(join(tmpdir(), 'apiary-container-'))
    const env = parseRuntimeEnv({ APIARY_HEADLESS: '1' }, [], false)
    const paths = containerPaths(env, dir, () => join(dir!, '.claude'))
    const c = createContainer(env, paths, {
      vsCodePath: null, zshPromptShim: join(dir, 'zsh'), linkHelper: { browser: join(dir, 'apiary-browser'), token: 'test' }, dirname: dir,
      statusBarKeychain: false, macSigned: false, isQuitting: () => false,
      homeDir: dir, host: 'test-host', appVersion: '0.0.0', resourcesDir: join(dir, 'resources'), cipher: memoryCipher(),
    })
    try {
      expect(c.service.pty).toBeDefined()
      // Chat and plugins are the container's, shared with the facade rather than rebuilt per caller.
      expect(c.chat).toBe(c.service.chat)
      expect(c.plugins).toBe(c.service.plugins)
      expect(c.plugins.list().map((p) => p.id)).toContain('gitlab-mr')
      expect(c.ipcState.sessionTracker).toBeDefined() // built, not started: its timers belong to the handlers
      expect(c.windowManager.front()).toBeNull()
      expect(await c.service.tree()).toEqual([]) // nothing refreshed, nothing discovered
      expect(c.settingsService.get()).toBeDefined()
      expect(c.updater).toBeNull() // no fake update and not packaged-with-feed: nothing started
    } finally {
      await c.service.dispose()
    }
    expect(existsSync(paths.dbPath)).toBe(true)
  })
})
