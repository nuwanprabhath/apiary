import { type JSX, useState } from 'react'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { PROVIDERS } from '@shared/providers'
import { ContextMenu, type MenuPosition } from '../../ui/ContextMenu'
import { GaugeIcon } from '../../ui/icons'

/** The meters with no room of their own: one button, and a line for each above it. */
export function MoreUsage({ items, onAct }: { items: StatusBarItem[]; onAct: (item: StatusBarItem) => void }): JSX.Element | null {
  const [at, setAt] = useState<MenuPosition | null>(null)
  if (items.length === 0) return null
  const label = `Usage of ${String(items.length)} more ${items.length === 1 ? 'agent' : 'agents'}`
  return (
    <>
      <button
        type="button" className="status-item" data-testid="status-more-usage"
        aria-label={label} title={label} aria-haspopup="menu" aria-expanded={at !== null}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ x: r.left, y: r.top - 2, above: true })
        }}
      >
        <GaugeIcon />
        <span>{items.length} more</span>
      </button>
      <ContextMenu
        testId="more-usage-menu"
        position={at}
        onClose={() => { setAt(null) }}
        items={items.map((item) => ({
          id: `usage-${item.pluginId}`,
          label: item.provider === undefined ? item.title : PROVIDERS[item.provider].text.label,
          detail: item.text,
          disabled: item.action.kind === 'none',
          disabledReason: item.title,
          run: () => { onAct(item) },
        }))}
      />
    </>
  )
}
