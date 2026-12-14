import type { MenuItemConstructorOptions } from 'electron'
import type { ClosedWindowRecord } from '../windows/sessionLayoutStore'

/** Longest a tab title runs in the label before it is cut. */
const MENU_TITLE_MAX = 40

const clip = (text: string): string => (text.length > MENU_TITLE_MAX ? `${text.slice(0, MENU_TITLE_MAX - 1)}…` : text)

/**
 * One closed window's label: its active tab's title and how many more it had, and when it closed
 * ("Fix the login bug + 2 more tabs — 14:05").
 */
function closedWindowLabel(
  record: ClosedWindowRecord,
  titleOf: (tabKey: string) => string | null,
  timeOf: (ms: number) => string = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
): string {
  const tabs = record.layout.panes.flatMap((p) => p.tabs)
  const activeKey = record.layout.panes.map((p) => p.activeTab).find((k) => k !== null && tabs.some((t) => t.key === k))
  const first = activeKey ?? tabs[0]?.key
  const title = clip(first === undefined ? 'Empty window' : titleOf(first) ?? 'Untitled tab')
  const more = tabs.length - 1
  const rest = more > 0 ? ` + ${more} more ${more === 1 ? 'tab' : 'tabs'}` : ''
  return `${title}${rest} — ${timeOf(record.closedAt)}`
}

/** File → Reopen Closed Window's items: newest first, or one disabled line when there are none. */
export function closedWindowItems(
  closed: ClosedWindowRecord[],
  titleOf: (tabKey: string) => string | null,
  onReopen: (closedAt: number) => void,
  timeOf?: (ms: number) => string,
): MenuItemConstructorOptions[] {
  if (closed.length === 0) return [{ label: 'No recently closed windows', enabled: false }]
  return closed.map((c) => ({ label: closedWindowLabel(c, titleOf, timeOf), click: () => { onReopen(c.closedAt) } }))
}
