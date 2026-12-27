/**
 * Status-bar plugins: items on the bar along the bottom of the session area. Unlike a session-bar
 * plugin, which is asked about one folder and branch, an item is about the whole app.
 *
 * As for session-bar plugins (src/main/plugins/CLAUDE.md), everything that crosses to the renderer
 * is data: hover detail and dashboards are typed sections (tables, gauges, charts, notes), never
 * markup, so a plugin cannot put arbitrary content in the window.
 */
import type { ProviderId } from './ids'

/** Colours an item or a gauge: the plugin says how urgent, the theme says what colour that is. */
export type StatusTone = 'normal' | 'warning' | 'danger'

export type StatusIcon = 'gauge' | 'refresh' | 'alert' | 'history' | 'link'

/** A chart series colour, from the theme's own palette. */
export type StatusSeriesColor = 'series-1' | 'series-2' | 'series-3' | 'series-4'

export type StatusSection =
  | { kind: 'heading'; text: string }
  | { kind: 'note'; text: string; muted?: boolean }
  /** Columns from `numericFrom` on are right-aligned. A row of all-empty cells is a spacer. */
  | { kind: 'table'; columns: string[]; rows: string[][]; numericFrom?: number; emphasiseLastRow?: boolean }
  | { kind: 'gauges'; gauges: { label: string; percent: number; tone: StatusTone; caption: string }[] }
  /** One stacked column per entry, segments in `series` order. */
  | {
    kind: 'stacked-bars'
    series: { label: string; color: StatusSeriesColor }[]
    columns: { label: string; title: string; values: number[]; totalLabel: string }[]
  }
  | { kind: 'line'; points: { label: string; value: number; title: string }[] }

export type StatusAction =
  /** Opens the item's dashboard (`statusBarPanel`). */
  | { kind: 'panel' }
  /** Asks the plugin to refresh now. */
  | { kind: 'refresh' }
  /** Opens Settings at `section` (`remote-clients`: General, where "Disconnect all…" is; `privacy`). */
  | { kind: 'settings'; section: string }
  | { kind: 'none' }

/** One limit as the bar draws it: a name of a few letters, how much is used, and when it starts afresh. */
export interface StatusMeter {
  /** "5h", "7d". */
  label: string
  percent: number
  tone: StatusTone
  /** Epoch ms; absent when not reported. */
  resetsAt?: number
}

export interface StatusBarItem {
  pluginId: string
  /** Whose meter this is; absent for an item that belongs to no provider. */
  provider?: ProviderId
  /** The text for a narrow bar. */
  short?: string
  /** Unique within the plugin. */
  id: string
  icon?: StatusIcon
  /** Everything the item says, in words; what is drawn when there are no `meters`. */
  text: string
  /** Drawn in place of `text`, which stays the accessible name. */
  meters?: StatusMeter[]
  /** Whose numbers these are, when a person has several accounts; drawn before the meters. */
  account?: string
  /** Accessible name and fallback tooltip. */
  title: string
  tone: StatusTone
  /** Showing the last known value because the latest refresh failed. */
  stale?: boolean
  /** A refresh is in flight (the icon spins). */
  busy?: boolean
  action: StatusAction
  /** What hovering the item shows. Empty: only `title`. */
  detail: StatusSection[]
}

export interface StatusBarPanel {
  title: string
  sections: StatusSection[]
  /** Whether the panel offers a Refresh button (it calls `statusBarRun` with `refresh`). */
  refreshable: boolean
}
