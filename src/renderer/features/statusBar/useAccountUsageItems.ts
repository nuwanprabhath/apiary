import { useMemo } from 'react'
import { usageItemId } from '@shared/domain/accounts'
import { PROVIDER_IDS, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { hasSeveralAccounts, useAccounts, useSessionAccount } from '../../state/accountsStore'
import { sessionIdOfTabKey, useWorkspaceSelector } from '../workspace'

/** The plugin whose items are one per account (`main/statusBar/claudeUsage/plugin.ts`). */
const USAGE_PLUGIN = 'claude-usage'

/** The session in the focused pane, or null when it shows none (empty, or a session still starting). */
function useFocusedSession(): SessionId | null {
  const key = useWorkspaceSelector((state) => {
    const pane = state.layout.panes.find((p) => p.id === state.activeColumnId) ?? state.layout.panes[0]
    const active = pane?.activeKey ?? null
    return active === null || state.pending.has(active) ? null : active
  })
  return key === null ? null : sessionIdOfTabKey(key)
}

const isUsageId = (id: string): boolean => id === 'usage' || id.startsWith('usage:')

const isAccountMeter = (i: StatusBarItem): boolean =>
  i.pluginId === USAGE_PLUGIN && i.action.kind !== 'consent' && isUsageId(i.id)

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
}

/**
 * Only the usage meter of the account the focused session runs under, or the default account's
 * when no pane has a session. With one account nothing is hidden, so the bar reads as it always did.
 * The consent question is not a meter and always shows.
 */
export function useAccountUsageItems(items: StatusBarItem[]): BarItem[] {
  const accounts = useAccounts()
  const sessionAccount = useSessionAccount(useFocusedSession())
  const shown = usageItemId(sessionAccount ?? accounts.defaultId)
  const several = hasSeveralAccounts(accounts)
  return useMemo(() => {
    const mine = several ? items.filter((i) => !isAccountMeter(i) || i.id === shown) : items
    const badged = new Set(mine.map(meterProvider).filter((p) => p !== null)).size > 1
    return inProviderOrder(mine).map((item) => ({ item, badge: badged ? meterProvider(item) : null }))
  }, [items, several, shown])
}
