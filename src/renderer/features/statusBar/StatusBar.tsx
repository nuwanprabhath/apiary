import { type CSSProperties, type JSX, useEffect, useRef, useState } from 'react'
import type { StatusBarItem, StatusBarPanel } from '@shared/domain/statusBar'
import { onStatusBarChanged, refreshStatusBarItem, statusBarPanel, useStatusBar } from '../../state/statusBarStore'
import { reportFailure } from '../../state/policy'
import { logBackgroundFailure } from '../../ui/fireAndForget'
import { useNarrowBar } from './StatusBarItemButton'
import { BarItems } from './BarItems'
import { meterViewOf } from './Meters'
import { MoreUsage } from './MoreUsage'
import { foldRefresh, RefreshUsage } from './RefreshUsage'
import { StatusPanelDialog } from './StatusPanelDialog'
import { ActivityIndicator } from './ActivityIndicator'
import { WindowButtons } from './WindowButtons'
import { useAppWindows } from '../../state/appWindowsStore'
import { useAccountUsageItems } from './useAccountUsageItems'
import { useActivities } from '../../state/activityStore'
import { pluginSection } from '../../state/agentSection'
import { ResidentBadges, useHasResidents, useResidentBarMenuItems } from '../residents'
import { type StatusBarTier, useStatusBarSize } from '../../state/statusBarSize'
import { LARGE_TEXT_FROM, residentSizesFor } from '../../state/residentSizes'
import { ContextMenu } from '../../ui/ContextMenu'
import { StatusBarResizeHandle, statusBarMenuItems } from './StatusBarResize'

/** The height, and in the tall tier the resident sizes that follow it (styles/36-residents.css reads them). */
function barStyle(height: number, tier: StatusBarTier): CSSProperties {
  const px = (n: number): string => `${String(n)}px`
  if (tier !== 'tall') return { '--status-bar-height': px(height) } as CSSProperties
  const s = residentSizesFor(height)
  return {
    '--status-bar-height': px(height),
    '--resident-orb-size-live': px(s.orb),
    '--resident-bee-size-live': px(s.bee),
    '--resident-pot-size-live': px(s.pot),
    '--resident-badge-height-live': px(s.badge),
  } as CSSProperties
}

interface Props {
  /** Opens Settings at a section — a dashboard's "Settings…" goes where its plugin's settings are. */
  onOpenSettings: (section: string) => void
  /** Drawn even with no items: pets are out and stand on it. */
  keep?: boolean
}

/**
 * The bar along the bottom of the session area: what the status-bar plugins contribute (Claude's
 * usage limits first), drawn as VS Code draws its status bar. Hover an item for its detail, click
 * for its action. Nothing here knows what any item is about.
 */
export function StatusBar({ onOpenSettings, keep = false }: Props): JSX.Element | null {
  const { shown, more } = useAccountUsageItems(useStatusBar())
  const { items, asked, busyWith } = foldRefresh(shown, more)
  const busy = useActivities().length > 0
  const residents = useHasResidents()
  const residentItems = useResidentBarMenuItems()
  const severalWindows = useAppWindows().length > 1
  const [panel, setPanel] = useState<{ item: StatusBarItem; data: StatusBarPanel | null } | null>(null)
  const { height, tier } = useStatusBarSize()
  const footer = useRef<HTMLElement | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [resizing, setResizing] = useState(false)

  const openPanel = async (item: StatusBarItem): Promise<void> => {
    setPanel({ item, data: null })
    try {
      const data = await statusBarPanel(item.pluginId, item.id)
      setPanel((cur) => (cur?.item.id === item.id && cur.item.pluginId === item.pluginId ? { item, data } : cur))
    } catch (e) {
      setPanel(null)
      reportFailure(e, 'Could not open the dashboard')
    }
  }

  const act = (item: StatusBarItem): void => {
    if (item.action.kind === 'refresh') refreshStatusBarItem(item.pluginId)
    else if (item.action.kind === 'panel') void openPanel(item)
    else if (item.action.kind === 'settings') onOpenSettings(item.action.section)
  }

  // Keeps an open dashboard current when the plugin's data changes (a refresh landed).
  useEffect(() => {
    if (panel === null) return
    const off = onStatusBarChanged(() => {
      statusBarPanel(panel.item.pluginId, panel.item.id).then((data) => {
        setPanel((cur) => (cur !== null && cur.item.id === panel.item.id ? { ...cur, data } : cur))
      }).catch((e: unknown) => { logBackgroundFailure(e, 'status-bar') })
    })
    return off
  }, [panel])

  const drawn = items.length > 0 || keep || busy || residents || severalWindows
  // Only meters that share the bar give up their long text.
  const narrow = useNarrowBar(footer, drawn) && items.some((i) => i.badge !== null)
  if (!drawn) return null
  return (
    <footer
      ref={footer}
      className="status-bar"
      data-testid="status-bar"
      aria-label="Status bar"
      data-size={tier}
      data-resizing={resizing ? 'true' : undefined}
      data-text={height >= LARGE_TEXT_FROM ? 'large' : undefined}
      style={barStyle(height, tier)}
      // A badge with a menu of its own has already claimed the right-click.
      onContextMenu={(e) => { if (e.defaultPrevented) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) }}
    >
      {resizing && <StatusBarResizeHandle height={height} bar={footer} onExit={() => { setResizing(false) }} />}
      <WindowButtons />
      <ActivityIndicator />
      {/* The free stretch left of the items: the floor pets walk on (features/pets). */}
      <span className="status-bar-spacer" data-testid="status-bar-floor" />
      <ResidentBadges onOpenSettings={onOpenSettings} />
      <BarItems
        items={items} tier={tier} view={meterViewOf(tier, height >= LARGE_TEXT_FROM)} narrow={narrow}
        refreshing={(pluginId) => busyWith.has(pluginId)}
        onAct={act}
      />
      <MoreUsage items={more} onAct={act} />
      <RefreshUsage pluginIds={asked} busy={busyWith.size > 0} />
      <ContextMenu
        items={[...statusBarMenuItems(height, resizing, () => { setResizing((on) => !on) }), ...residentItems]}
        position={menu}
        onClose={() => { setMenu(null) }}
        testId="status-bar-menu"
      />
      {panel !== null && (
        <StatusPanelDialog
          title={panel.data?.title ?? itemTitle(panel.item)}
          panel={panel.data}
          onClose={() => { setPanel(null) }}
          onRefresh={() => { refreshStatusBarItem(panel.item.pluginId) }}
          onOpenSettings={() => { setPanel(null); onOpenSettings(pluginSection(panel.item.pluginId)) }}
        />
      )}
    </footer>
  )
}

function itemTitle(item: StatusBarItem): string {
  return item.title !== '' ? item.title : item.text
}
