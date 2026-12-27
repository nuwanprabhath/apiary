import { type JSX, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProviderId } from '@shared/domain/ids'
import type { StatusBarItem, StatusIcon } from '@shared/domain/statusBar'
import { AlertIcon, GaugeIcon, HistoryIcon, LinkIcon, RefreshIcon } from '../../ui/icons'
import { HOVER_DELAY_MS } from '../../ui/HoverCard'
import { ProviderBadge } from '../../ui/ProviderBadge'
import type { StatusBarTier } from '../../state/statusBarSize'
import { Meters, type MeterView } from './Meters'
import { StatusSections } from './StatusSections'
import { agentText } from '@shared/providers'
import { tooltip } from '@shared/text'

/** A bar narrower than this has no room for two meters' full text. */
const NARROW_BELOW_PX = 700

/** Whether the bar is narrow. `drawn` says the bar is in the page, so it can be measured. */
export function useNarrowBar(bar: RefObject<HTMLElement | null>, drawn: boolean): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = bar.current
    if (el === null) return
    const measure = (): void => { setNarrow(el.clientWidth < NARROW_BELOW_PX) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [bar, drawn])
  return narrow
}

function Icon({ icon, busy }: { icon: StatusIcon; busy: boolean }): JSX.Element {
  const cls = busy ? 'spinner' : undefined
  switch (icon) {
    case 'refresh': return <RefreshIcon className={cls} />
    case 'alert': return <AlertIcon />
    case 'history': return <HistoryIcon />
    case 'gauge': return <GaugeIcon />
    case 'link': return <LinkIcon />
  }
}

/** In the tall bar an item's text reads as a headline over the rest: split on its " · " separators. */
function ItemText({ text, tier }: { text: string; tier: StatusBarTier }): JSX.Element {
  const [first, ...rest] = text.split(' · ')
  if (tier !== 'tall' || rest.length === 0) return <span className="status-item-text">{text}</span>
  return (
    <span className="status-item-text status-item-lines">
      <span className="status-item-line1">{first}</span>
      <span className="status-item-line2">{rest.join(' · ')}</span>
    </span>
  )
}

interface Props {
  item: StatusBarItem
  tier: StatusBarTier
  /** Whose meter this is, when the bar has more than one provider's; the badge takes the gauge's place. */
  badge: ProviderId | null
  short: boolean
  /** New numbers are being asked for. */
  refreshing: boolean
  view: MeterView
  /** The limits the agents stacked with this one show, so the same ones stand under each other. */
  columns?: readonly string[]
  onClick: () => void
}

export function StatusBarItemButton({ item, tier, badge, short, refreshing, view, columns, onClick }: Props): JSX.Element {
  const ref = useRef<HTMLButtonElement | null>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const timer = useRef<number | null>(null)
  const clear = (): void => { if (timer.current !== null) window.clearTimeout(timer.current); timer.current = null }
  useEffect(() => clear, [])
  const hasDetail = item.detail.length > 0
  const brief = short ? item.short : undefined
  const text = brief ?? item.text
  const meters = item.meters ?? []
  const metered = meters.length > 0
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="status-item"
        data-testid={`status-item-${item.pluginId}-${item.id}`}
        data-tone={item.tone}
        data-stale={item.stale === true}
        data-short={brief === undefined ? undefined : true}
        data-metered={metered || undefined}
        data-refreshing={(metered && refreshing) || undefined}
        aria-label={item.text !== '' ? `${item.title}: ${item.text}` : item.title}
        title={hasDetail ? undefined : tooltip(item.title)}
        disabled={item.action.kind === 'none'}
        onClick={() => { clear(); setAnchor(null); onClick() }}
        onMouseEnter={() => {
          if (!hasDetail) return
          clear()
          timer.current = window.setTimeout(() => { setAnchor(ref.current?.getBoundingClientRect() ?? null) }, HOVER_DELAY_MS)
        }}
        onMouseLeave={() => { clear(); setAnchor(null) }}
        onFocus={() => { if (hasDetail) setAnchor(ref.current?.getBoundingClientRect() ?? null) }}
        onBlur={() => { setAnchor(null) }}
      >
        {badge !== null && <ProviderBadge provider={badge} />}
        {item.icon !== undefined && (item.icon !== 'gauge' || badge === null) && <Icon icon={item.icon} busy={item.busy === true && !metered} />}
        {metered
          ? <Meters meters={meters} view={view} short={short} columns={columns} owner={item.account ?? (badge === null ? undefined : agentText(badge).label)} />
          : text !== '' && <ItemText text={text} tier={tier} />}
        {item.stale === true && <HistoryIcon />}
      </button>
      {anchor !== null && createPortal(
        <div
          className="status-hover"
          data-testid="status-hover"
          role="tooltip"
          style={{ right: Math.max(8, window.innerWidth - anchor.right), bottom: window.innerHeight - anchor.top + 6 }}
        >
          <StatusSections sections={item.detail} />
        </div>,
        document.body,
      )}
    </>
  )
}
