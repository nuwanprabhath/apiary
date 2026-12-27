import type { JSX } from 'react'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { refreshStatusBarItem } from '../../state/statusBarStore'
import { RefreshIcon } from '../../ui/icons'
import type { BarItem } from './useAccountUsageItems'

interface Folded {
  /** The items to draw. */
  items: BarItem[]
  /** The plugins the one button asks; none while no limit is drawn. */
  asked: string[]
  /** Those of them asking for new numbers now. */
  busyWith: ReadonlySet<string>
}

/** While limits are drawn, one button refreshes every agent's, in place of a plugin's own `refresh` item. */
export function foldRefresh(shown: BarItem[], more: StatusBarItem[]): Folded {
  const all = [...shown.map(({ item }) => item), ...more]
  if (!all.some((i) => (i.meters?.length ?? 0) > 0)) return { items: shown, asked: [], busyWith: new Set() }
  const usage = all.filter((i) => i.action.kind === 'refresh' || (i.provider !== undefined && i.action.kind === 'panel'))
  return {
    items: shown.filter(({ item }) => item.action.kind !== 'refresh'),
    asked: [...new Set(usage.map((i) => i.pluginId))],
    busyWith: new Set(usage.filter((i) => i.busy === true).map((i) => i.pluginId)),
  }
}

export function RefreshUsage({ pluginIds, busy }: { pluginIds: string[]; busy: boolean }): JSX.Element | null {
  if (pluginIds.length === 0) return null
  return (
    <button
      type="button" className="status-item" data-testid="status-refresh-usage" aria-label="Refresh usage" title="Refresh usage" aria-busy={busy}
      data-ui-allow="misaligned-row: centred on all the stacked agents, which it refreshes together, not on one of them"
      onClick={() => { for (const id of pluginIds) refreshStatusBarItem(id) }}
    >
      <RefreshIcon className={busy ? 'spinner' : undefined} />
    </button>
  )
}
