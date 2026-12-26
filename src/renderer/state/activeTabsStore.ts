import type { ActiveTabPayload } from '@shared/api'
import type { SessionProvider } from '@shared/domain/ids'
import { strongestActivity } from '@shared/activity'
import { sameNotice, type TerminalNotice } from '@shared/terminalNotice'
import { sameQuestion, type TerminalQuestion } from '@shared/terminalQuestion'
import { createIpcStore } from './createIpcStore'
import { providerSet } from './providerSet'
import { onRemoteReconnected } from './remote'

/**
 * Field-by-field equality: main coalesces `activeTabsChanged` to twice a second while any pty is
 * printing, so without this every tick gave consumers a fresh array. `windowNumber`/`key` identify
 * the tab; `view`/`status`/`label`/`notice`/`question` are the only fields that can change under it.
 */
export function tabsEqual(a: ActiveTabPayload[], b: ActiveTabPayload[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x === undefined || y === undefined) return false
    if (
      x.windowNumber !== y.windowNumber || x.key !== y.key || x.view !== y.view
      || x.status !== y.status || x.label !== y.label || !sameNotice(x.notice, y.notice) || !sameQuestion(x.question, y.question)
    ) return false
  }
  return true
}

/**
 * Every open tab across every window, with its derived activity status, kept live.
 *
 * `onActiveTabsChanged` carries no payload — it says "ask again" — so each signal starts a fetch,
 * and overlapping ones resolve latest-request-wins: a slow answer to an earlier signal never lands
 * on top of a newer one. A transient failure leaves the list showing what it last knew (and is
 * logged); the signal fires again within a second or two whenever anything is running.
 */
const activeTabsStore = createIpcStore<ActiveTabPayload[]>({
  scope: 'tabs',
  initial: [],
  equal: tabsEqual,
  fetch: () => window.apiary.activeTabs(),
  subscribe: (_push, invalidate) => {
    const off = [window.apiary.onActiveTabsChanged(invalidate), onRemoteReconnected(invalidate)]
    return () => { for (const f of off) f() }
  },
})

export function useActiveTabs(): ActiveTabPayload[] {
  return activeTabsStore.useStore()
}

/** The agents with an open tab, in any window. */
export function useOpenProviders(): ReadonlySet<SessionProvider> {
  return activeTabsStore.useStore((tabs) => providerSet(tabs.map((t) => t.provider)))
}

/**
 * What the tabs `keys` are doing, as one word for a pane: `running` if any runs, else `waiting` if
 * any waits, else null; with `waitingFirst` (a pane collapsed to a rail) a session waiting on the
 * person wins over one running. A primitive, so a pane reading it re-renders only when the word
 * changes, not on every activity broadcast.
 */
export function usePaneActivity(keys: readonly string[], waitingFirst = false): 'running' | 'waiting' | null {
  return activeTabsStore.useStore((tabs) => {
    const statuses = tabs.filter((t) => keys.includes(t.key)).map((t) => t.status)
    if (waitingFirst && statuses.includes('waiting')) return 'waiting'
    const strongest = strongestActivity(statuses)
    return strongest === 'running' || strongest === 'waiting' ? strongest : null
  })
}

/** The question Claude is asking on the terminal behind the tab `key`, or null. */
export function useTerminalQuestion(key: string): TerminalQuestion | null {
  return activeTabsStore.useStore((tabs) => tabs.find((t) => t.key === key && t.question !== undefined)?.question ?? null)
}

/** The note Claude Code shows on the terminal behind the tab `key`, or null. */
export function useTerminalNotice(key: string): TerminalNotice | null {
  return activeTabsStore.useStore((tabs) => tabs.find((t) => t.key === key && t.notice !== undefined)?.notice ?? null)
}

/**
 * What a window's tabs are doing, for its button in the status bar: `waiting` if any waits for the
 * person (that is what a glance at the bar is for), else `running` if any runs, else null. Only this
 * machine's windows: in a remote window the tabs are the work machine's, whose window numbers are
 * not this machine's.
 */
export function useWindowActivity(windowNumber: number, inRemoteWindow: boolean): 'running' | 'waiting' | null {
  return activeTabsStore.useStore((tabs) => {
    if (inRemoteWindow) return null
    const statuses = tabs.filter((t) => t.windowNumber === windowNumber).map((t) => t.status)
    if (statuses.includes('waiting')) return 'waiting'
    return statuses.includes('running') ? 'running' : null
  })
}

/** Every open tab right now: joins a fetch already under way for the same signal, so a store woken
 *  by `activeTabsChanged` alongside this one reads the tabs that signal is about. */
export const currentActiveTabs = (): Promise<ActiveTabPayload[]> => activeTabsStore.current()
