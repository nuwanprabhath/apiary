import type { JSX } from 'react'
import type { StatusBarItem } from '@shared/domain/statusBar'
import type { StatusBarTier } from '../../state/statusBarSize'
import type { MeterView } from './Meters'
import { StatusBarItemButton } from './StatusBarItemButton'
import type { BarItem } from './useAccountUsageItems'

interface Props {
  items: BarItem[]
  tier: StatusBarTier
  view: MeterView
  narrow: boolean
  refreshing: (pluginId: string) => boolean
  onAct: (item: StatusBarItem) => void
}

/** Agents under each other, where the bar has the height for it. */
const ROWS = 2

/** The bar's items. With several agents and room for two lines, their meters stand in rows whose columns line up. */
export function BarItems({ items, tier, view, narrow, refreshing, onAct }: Props): JSX.Element {
  const stacked = view === 'line' ? [] : items.filter((i) => i.badge !== null)
  const button = ({ item, badge, short }: BarItem, columns?: readonly string[]): JSX.Element => (
    <StatusBarItemButton
      key={`${item.pluginId}:${item.id}`}
      item={item} tier={tier} badge={badge} view={view} columns={columns}
      short={(narrow && badge !== null) || (short && columns === undefined)}
      refreshing={refreshing(item.pluginId)}
      onClick={() => { onAct(item) }}
    />
  )
  const stacks = Array.from({ length: Math.ceil(stacked.length / ROWS) }, (_, i) => stacked.slice(i * ROWS, (i + 1) * ROWS))
  return (
    <>
      {stacks.map((rows) => {
        const columns = [...new Set(rows.flatMap(({ item }) => item.meters?.map((m) => m.label) ?? []))]
        const limits = narrow ? 1 : Math.max(1, columns.length)
        return (
          <span key={rows.map(({ item }) => item.pluginId).join(' ')} className="status-stack" style={{ gridTemplateColumns: `repeat(${String(3 + limits * 3)}, auto)` }}>
            {rows.map((row) => button(row, columns))}
          </span>
        )
      })}
      {items.filter((i) => !stacked.includes(i)).map((i) => button(i))}
    </>
  )
}
