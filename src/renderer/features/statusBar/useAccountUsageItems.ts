import { useMemo } from 'react'
import { usageItemId } from '@shared/domain/accounts'
import { PROVIDER_IDS, type ProviderId, type SessionId, type SessionProvider } from '@shared/domain/ids'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { hasSeveralAccounts, useAccounts, useSessionAccount } from '../../state/accountsStore'
import { useProviders } from '../../state/providersStore'
import { sessionIdOfTabKey, useWorkspaceSelector, type WorkspaceState } from '../workspace'

/** The plugin whose items are one per account (`main/statusBar/claudeUsage/plugin.ts`). */
const USAGE_PLUGIN = 'claude-usage'

/** The focused pane's tab, or null when it shows none. */
function focusedKey(state: WorkspaceState): string | null {
  const pane = state.layout.panes.find((p) => p.id === state.activeColumnId) ?? state.layout.panes[0]
  return pane?.activeKey ?? null
}

/** The session in the focused pane, or null when it shows none (empty, or a session still starting). */
function useFocusedSession(): SessionId | null {
  const key = useWorkspaceSelector((state) => {
    const active = focusedKey(state)
    return active === null || state.pending.has(active) ? null : active
  })
  return key === null ? null : sessionIdOfTabKey(key)
}

/** The agent in the focused pane, a session still starting included. */
const useFocusedAgent = (): SessionProvider | null => useWorkspaceSelector((state) => {
  const key = focusedKey(state)
  return key === null ? null : state.openSessions.get(key)?.provider ?? state.pending.get(key)?.provider ?? null
})

const isUsageId = (id: string): boolean => id === 'usage' || id.startsWith('usage:')

const isAccountMeter = (i: StatusBarItem): boolean =>
  i.pluginId === USAGE_PLUGIN && i.action.kind !== 'settings' && isUsageId(i.id)

/** The provider whose meter `item` is, or null when it is not a meter. */
const meterProvider = (item: StatusBarItem): ProviderId | null =>
  item.provider !== undefined && isUsageId(item.id) ? item.provider : null

/**
 * The providers' items in the order of `PROVIDER_IDS`, in the places providers' items already had,
 * so a meter stays where the eye expects it. Everything else stays put.
 */
function inProviderOrder(items: StatusBarItem[]): StatusBarItem[] {
  const rank = (i: StatusBarItem): number => PROVIDER_IDS.indexOf(i.provider ?? 'claude')
  const ordered = items.filter((i) => i.provider !== undefined).sort((a, b) => rank(a) - rank(b))
  let next = 0
  return items.map((i) => (i.provider === undefined ? i : ordered[next++] ?? i))
}

/** An item and, when the bar holds more than one provider's meter, whose it is. */
export interface BarItem {
  item: StatusBarItem
  badge: ProviderId | null
  /** Shows its short text, whatever the room. */
  short: boolean
}

export interface BarItems {
  shown: BarItem[]
  /** The meters behind the bar's one button. */
  more: StatusBarItem[]
}

/** The meters of three agents or more do not fit side by side: one leads, and any that warns stays in sight. */
const MOST_SIDE_BY_SIDE = 2

function arrange(items: StatusBarItem[], focused: SessionProvider | null, defaultProvider: ProviderId): BarItems {
  const ordered = inProviderOrder(items)
  const metered = [...new Set(ordered.map(meterProvider).filter((p) => p !== null))]
  if (metered.length <= MOST_SIDE_BY_SIDE) {
    return { shown: ordered.map((item) => ({ item, badge: metered.length > 1 ? meterProvider(item) : null, short: false })), more: [] }
  }
  const lead = metered.find((p) => p === focused) ?? metered.find((p) => p === defaultProvider) ?? metered[0]
  const inSight = new Set(ordered.filter((i) => meterProvider(i) !== null && (i.provider === lead || i.tone !== 'normal')).map((i) => i.provider))
  const drawn = ordered.filter((i) => i.provider === undefined || inSight.has(i.provider))
  const ofLead = (i: StatusBarItem): boolean => i.provider === lead
  const rank = (i: StatusBarItem): number => (i.provider === undefined ? 0 : ofLead(i) ? 1 : 2)
  return {
    shown: drawn.sort((a, b) => rank(a) - rank(b)).map((item) => ({ item, badge: meterProvider(item), short: !ofLead(item) })),
    more: ordered.filter((i) => meterProvider(i) !== null && !inSight.has(i.provider)),
  }
}

/**
 * Only the usage meter of the account the focused session runs under, or the default account's
 * when no pane has a session. With one account nothing is hidden, so the bar reads as it always did.
 * The item shown while privacy mode holds the meter always shows.
 */
export function useAccountUsageItems(items: StatusBarItem[]): BarItems {
  const accounts = useAccounts()
  const sessionAccount = useSessionAccount(useFocusedSession())
  const focused = useFocusedAgent()
  const { defaultProvider } = useProviders()
  const shown = usageItemId(sessionAccount ?? accounts.defaultId)
  const several = hasSeveralAccounts(accounts)
  return useMemo(
    () => arrange(several ? items.filter((i) => !isAccountMeter(i) || i.id === shown) : items, focused, defaultProvider),
    [items, several, shown, focused, defaultProvider],
  )
}
