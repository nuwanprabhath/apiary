/**
 * Tabs, layout reports and windows in the fake, modelled on main's tab registry and tab mover: this
 * window (`THIS_WINDOW`) reports the tabs it has open, a tab torn off or dropped on the desktop is
 * announced as claimed to every window and filed under a window of its own, and a tab adopted here
 * is handed to this window. A tab whose session has a chat reads that chat's activity. Any other tab
 * keeps the status it was given, which a test sets through `fake.state.tabs`: the fake models chats,
 * not terminals, and stores no pty id to tell them apart. The contract (`tests/contract/clauses/tabs.ts`)
 * pins it.
 */
import type { ApiaryApi } from '@shared/api'
import { chatActivity } from '@shared/activity'
import type { SessionProvider } from '@shared/domain/ids'
import type { ActiveTabPayload, TabTransfer } from '@shared/domain/tabs'
import { DETACHED_WINDOW_NUMBER, THIS_WINDOW, WINDOW_PICTURE } from '../../contract/world'
import type { Env } from './state'

type TabsApi = Pick<ApiaryApi,
  | 'reportLayout' | 'reportTabs' | 'activeTabs' | 'focusTab' | 'tabDropped' | 'tabDetach' | 'tabAdoptHere'
  | 'appWindows' | 'appWindowRaise' | 'appWindowPreview'>

export function tabsApi(env: Env): TabsApi {
  const { state, emit } = env
  const { x, y, width, height } = THIS_WINDOW.bounds
  const inThisWindow = (at: { x: number; y: number }): boolean => at.x >= x && at.x <= x + width && at.y >= y && at.y <= y + height

  /** A new terminal's tab is its pty's provider's; any other, its session's. */
  const providerOf = (key: string, ptyId: string | null): SessionProvider =>
    (ptyId === null ? undefined : env.ptyProviders.get(ptyId)) ?? env.find(key)?.provider ?? 'claude'

  /** Files a moved tab under `windowNumber` right away, ahead of that window's own report. */
  const handOver = (tab: TabTransfer, windowNumber: number): void => {
    const moved: ActiveTabPayload = { windowNumber, key: tab.key, view: tab.view, status: 'stopped', provider: providerOf(tab.key, tab.ptyId), label: null }
    state.tabs = [...state.tabs.filter((t) => t.key !== tab.key), moved]
    emit('activeTabsChanged')
  }
  const tearOff = (tab: TabTransfer): void => {
    emit('tabClaimed', tab.key)
    handOver(tab, DETACHED_WINDOW_NUMBER)
  }

  return {
    reportLayout: async () => {},
    // A report says which tabs there are, not what runs in them: as in main, a tab keeps its status.
    reportTabs: (tabs) => {
      const statusOf = (key: string): ActiveTabPayload['status'] => state.tabs.find((t) => t.windowNumber === THIS_WINDOW.number && t.key === key)?.status ?? 'stopped'
      const mine = tabs.map((t): ActiveTabPayload => ({ windowNumber: THIS_WINDOW.number, key: t.key, view: t.view, status: statusOf(t.key), provider: providerOf(t.key, t.ptyId), label: t.label }))
      state.tabs = [...mine, ...state.tabs.filter((t) => t.windowNumber !== THIS_WINDOW.number)]
      emit('activeTabsChanged')
    },
    activeTabs: async () => state.tabs.map((t) => {
      const chat = state.chats.get(t.key)
      return chat === undefined ? t : { ...t, status: chatActivity(chat) }
    }),
    // As main: true when a window has that number. Another window exists here only as the tabs it lists.
    focusTab: async (windowNumber, key) => {
      if (windowNumber !== THIS_WINDOW.number) return state.tabs.some((t) => t.windowNumber === windowNumber)
      emit('selectTab', key)
      return true
    },
    tabDropped: async (tab, at) => { if (!inThisWindow(at)) tearOff(tab) },
    tabDetach: async (tab) => { tearOff(tab) },
    // This machine's windows, as a test arranges them in `fake.state.appWindows` (this one alone by
    // default). Raising one focuses it, and every window hears so; a picture is the loopback's.
    appWindows: async () => state.appWindows,
    appWindowRaise: async (windowNumber) => {
      if (!state.appWindows.some((w) => w.number === windowNumber)) return
      state.appWindows = state.appWindows.map((w) => ({ ...w, focused: w.number === windowNumber, minimized: w.number === windowNumber ? false : w.minimized }))
      emit('appWindowsChanged')
    },
    appWindowPreview: async (windowNumber) => {
      const win = state.appWindows.find((w) => w.number === windowNumber)
      return win === undefined || win.minimized ? null : state.appWindowPictures.get(windowNumber) ?? WINDOW_PICTURE
    },
    // Dropped on a strip in this window: the tab is handed here, and nobody is told it was claimed.
    tabAdoptHere: async (tab) => {
      emit('tabAdopt', tab)
      handOver(tab, THIS_WINDOW.number)
    },
  }
}
