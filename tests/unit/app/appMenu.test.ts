import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/api'
import type { ProviderId } from '@shared/domain/ids'
import type { ProvidersState } from '@shared/domain/provider'
import { capabilitiesOf } from '@shared/providers'
import type { ProviderOptionsMap } from '@shared/settings/providerOptions'
import type { Container } from '../../../src/main/app/container'
import { FakeWindow } from '../support/fakeWindows'
import { must } from '../support/must'

const { set, pick } = vi.hoisted(() => ({
  set: vi.fn<(template: MenuItemConstructorOptions[]) => void>(),
  pick: vi.fn(async (..._args: unknown[]) => ({ canceled: false, filePaths: ['/work/a'] })),
}))
vi.mock('electron', async () => ({
  app: { name: 'Apiary' }, BrowserWindow: (await import('../support/fakeWindows')).FakeWindow,
  Menu: { buildFromTemplate: (template: unknown) => template, setApplicationMenu: set },
  dialog: { showOpenDialog: pick, showMessageBox: vi.fn() }, screen: { getAllDisplays: () => [] }, shell: {},
}))
const { installAppMenu } = await import('../../../src/main/app/appMenu')
const { broadcast } = await import('../../../src/main/windows/broadcast')
const { WindowManager } = await import('../../../src/main/windows/windowManager')

const agents = (on: ProviderId[], defaultProvider: ProviderId = 'claude'): ProvidersState => ({
  defaultProvider,
  providers: (['claude', 'antigravity'] as const).map((id) => ({
    id, enabled: on.includes(id), readiness: 'ready', version: null, capabilities: capabilitiesOf(id), models: null,
  })),
})
const BOTH: ProviderId[] = ['claude', 'antigravity']

function menuOf(first: ProvidersState) {
  let providers = first
  let settings: { providerOptions: ProviderOptionsMap } = { providerOptions: {} }
  const listeners: ((next: typeof settings, prev: typeof settings) => void)[] = []
  const newSessionInFolder = vi.fn(async (_folder: string, { provider }: { provider: ProviderId }) => ({ ptyId: `new:${provider}` }))
  const windowManager = new WindowManager({
    settingsService: { get: () => ({ windowBounds: null, systemTitleBar: false, confirmCloseWindowWithTabs: false }), patch: () => {} },
    sessionLayoutStore: null, tabRegistry: null, headless: true, dirname: '/app/main', rendererUrl: undefined, isQuitting: () => false,
  })
  const container = {
    windowManager, service: { providers: { state: () => providers }, newSessionInFolder }, updater: null, sessionTitle: () => null,
    settingsService: { get: () => settings, onChange: (fn: (typeof listeners)[number]) => { listeners.push(fn) } },
    hostDirectory: { snapshot: () => [], subscribe: () => () => {} }, sessionLayoutStore: { closedWindows: () => [], onClosedChange: () => {} },
  }
  installAppMenu(container as Partial<Record<keyof Container, unknown>> as Container, { openRemoteHost: vi.fn(), otherRemoteHost: vi.fn(), resetTheme: vi.fn() })
  return {
    windowManager, newSessionInFolder,
    open: (remote?: string): FakeWindow => {
      const { webContentsId } = windowManager.open(remote === undefined ? {} : { remote: { host: remote } })
      return must(FakeWindow.getAllWindows().find((w) => w.webContents.id === webContentsId))
    },
    agentsChange: (next: ProvidersState) => { providers = next; broadcast(IPC.providersChanged, next) },
    choose: (providerOptions: ProviderOptionsMap) => {
      const prev = settings
      settings = { providerOptions }
      for (const fn of listeners) fn(settings, prev)
    },
  }
}

const newSession = (): MenuItemConstructorOptions =>
  must((must(set.mock.lastCall)[0].find((m) => m.label === 'File')?.submenu as MenuItemConstructorOptions[]).find((i) => /New Session/.test(i.label ?? '')))
const choices = (): (string | undefined)[] | undefined => (newSession().submenu as MenuItemConstructorOptions[] | undefined)?.map((i) => i.label)
const click = (item: MenuItemConstructorOptions | undefined): void => { item?.click?.(null as never, undefined, null as never) }
const checkForUpdates = (): MenuItemConstructorOptions =>
  must(must(set.mock.lastCall)[0].flatMap((m) => (m.submenu ?? []) as MenuItemConstructorOptions[]).find((i) => i.label === 'Check for Updates...'))
const started = (win: FakeWindow): unknown[] => win.webContents.sent.filter((s) => s.channel === IPC.newSessionStarted.channel).flatMap((s) => s.args)

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { FakeWindow.closeAll() })

describe('the agents in File > New Session in Folder', () => {
  it('follow what is switched on and which is the default, and the one chosen starts', async () => {
    const menu = menuOf(agents(['claude']))
    menu.open()
    expect(choices()).toBeUndefined()

    menu.agentsChange(agents(BOTH))
    expect(choices()).toEqual(['Claude...', 'Antigravity...'])
    click((newSession().submenu as MenuItemConstructorOptions[])[1])
    await vi.waitFor(() => { expect(menu.newSessionInFolder).toHaveBeenCalledWith('/work/a', { provider: 'antigravity' }) })

    menu.agentsChange(agents(BOTH, 'antigravity'))
    expect(choices()).toEqual(['Antigravity...', 'Claude...'])
  })

  it('leave out one hidden from the start menus, as soon as it is hidden and until it is shown again', () => {
    const menu = menuOf(agents(BOTH))
    menu.choose({ antigravity: { showInStartMenus: false } })
    expect(choices()).toBeUndefined()
    menu.choose({})
    expect(choices()).toEqual(['Claude...', 'Antigravity...'])
  })
})

describe('File > New Session in Folder with a remote window in front', () => {
  it('starts here, so its folder picker and its tab belong to the last used window of this machine', async () => {
    const menu = menuOf(agents(['claude']))
    const [older, last, untouched, remote] = [menu.open(), menu.open(), menu.open(), menu.open('work-box')]
    last.focus()
    remote.focus()
    click(newSession())
    await vi.waitFor(() => { expect(menu.newSessionInFolder).toHaveBeenCalled() })
    await vi.waitFor(() => { expect([older, last, untouched, remote].map((w) => started(w).length)).toEqual([0, 1, 0, 0]) })
    expect(pick.mock.lastCall?.[0]).toBe(last)
    expect(menu.windowManager.front()).toBe(last)
  })

  it('opens a window of this machine when there is none, and asks for the folder once it has drawn', async () => {
    const menu = menuOf(agents(['claude']))
    const remote = menu.open('work-box')
    let drawn: boolean | undefined
    pick.mockImplementationOnce(async (win) => { drawn = (win as FakeWindow).drawn; return { canceled: false, filePaths: ['/work/a'] } })
    click(newSession())
    await vi.waitFor(() => { expect(menu.newSessionInFolder).toHaveBeenCalled() })
    const opened = FakeWindow.getAllWindows().filter((w) => w !== remote)
    expect(opened).toHaveLength(1)
    await vi.waitFor(() => { expect(started(must(opened[0]))).toHaveLength(1) })
    expect(started(remote)).toHaveLength(0)
    expect(drawn).toBe(true)
  })
})

describe('Check for Updates', () => {
  it('leaves a window off the screen that a run keeps there', () => {
    const win = menuOf(agents(['claude'])).open()
    win.hidden = true
    click(checkForUpdates())
    expect(win.isVisible()).toBe(false)
  })
})
