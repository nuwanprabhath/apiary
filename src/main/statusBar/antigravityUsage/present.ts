/** How Antigravity's meter looks: pure functions of what the plugin last learned. */
import type { ProviderUsage, UsageWindow } from '@shared/domain/provider'
import type { StatusBarItem, StatusBarPanel, StatusSection } from '@shared/domain/statusBar'
import { relativeTime, toneFor, type Thresholds } from '../claudeUsage/present'

export interface Known {
  usage: ProviderUsage
  /** Why the latest read failed; the numbers are then the last ones read. */
  error: string | undefined
}

const percent = (w: UsageWindow): string => `${String(Math.round(w.usedPercent))}%`

/** "2:20 pm" within a day, "Wed 2:20 pm" further off; nothing when the report gave no time. */
function resetLabel(ms: number | null, now: number): string {
  if (ms === null) return ''
  const far = ms - now >= 24 * 60 * 60 * 1000
  return new Date(ms).toLocaleString([], { ...(far ? { weekday: 'short' as const } : {}), hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase()
}

const tightest = (usage: ProviderUsage): UsageWindow | undefined =>
  [...usage.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0]

function updated({ usage, error }: Known, now: number): StatusSection {
  const why = error === undefined ? '' : ` — ${error}`
  return { kind: 'note', muted: true, text: `Updated ${relativeTime(usage.fetchedAtMs, now)}${why}` }
}

export function meterItem(known: Known, thresholds: Thresholds, now: number): Omit<StatusBarItem, 'pluginId'> {
  const { usage, error } = known
  const worst = tightest(usage)
  const reset = worst === undefined ? '' : resetLabel(worst.resetsAtMs, now)
  const text = worst === undefined ? 'Antigravity' : `${worst.label.replace(/ Limit$/, '')} ${percent(worst)}${reset === '' ? '' : ` (${reset})`}`
  return {
    id: 'usage', icon: 'gauge', text, title: 'Antigravity usage', stale: error !== undefined, action: { kind: 'panel' },
    ...(worst === undefined ? {} : { short: percent(worst) }),
    tone: toneFor(Math.round(worst?.usedPercent ?? 0), thresholds),
    detail: [
      { kind: 'heading', text: 'Antigravity Usage' },
      {
        kind: 'table', columns: ['Model group', 'Limit', 'Used', 'Resets'], numericFrom: 2,
        rows: usage.windows.map((w) => [w.group ?? '', w.label, percent(w), resetLabel(w.resetsAtMs, now)]),
      },
      updated(known, now),
    ],
  }
}

export function limitsPanel(known: Known | undefined, error: string | undefined, thresholds: Thresholds, now: number): StatusBarPanel {
  const sections: StatusSection[] = [{ kind: 'heading', text: 'Rate limits' }]
  if (known === undefined) {
    sections.push({ kind: 'note', muted: true, text: error ?? 'No limits read yet.' })
  } else {
    sections.push({
      kind: 'gauges',
      gauges: known.usage.windows.map((w) => ({
        label: w.group === null ? w.label : `${w.group} · ${w.label}`,
        percent: Math.round(w.usedPercent),
        tone: toneFor(Math.round(w.usedPercent), thresholds),
        caption: w.resetsAtMs === null ? '' : `resets ${resetLabel(w.resetsAtMs, now)}`,
      })),
    }, updated(known, now))
  }
  sections.push({ kind: 'note', muted: true, text: 'As reported by `agy usage`.' })
  return { title: 'Antigravity Usage', sections, refreshable: true }
}
