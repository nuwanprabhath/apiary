/** How an agent's usage meter looks: pure functions of what the plugin last learned. */
import type { ProviderUsage, UsageWindow } from '@shared/domain/provider'
import type { StatusBarItem, StatusMeter, StatusBarPanel, StatusSection } from '@shared/domain/statusBar'
import { relativeTime, toneFor, type Thresholds } from '../meterParts'

/** Whose limits these are, in its descriptor's words. */
export interface MeterAgent {
  label: string
  /** The program that reports them. */
  command: string
}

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

/** An agent's own name for a limit, in the few letters the bar has room for: "Five Hour Limit" is "5h". */
export function shortWindow(label: string): string {
  const name = label.replace(/ limit$/i, '')
  if (/^weekly$/i.test(name)) return '7d'
  const hours = /^(\d+|five)[- ]hours?$/i.exec(name)?.[1]
  return hours === undefined ? name : `${hours.toLowerCase() === 'five' ? '5' : hours}h`
}

/** Hours before days, then what has a name of its own. */
const windowRank = (short: string): number => (/^\d+h$/.test(short) ? 0 : short === '7d' ? 1 : 2)

/** The tightest of each kind of limit (an agent may have one per model group), the shortest window first. */
function metersOf(usage: ProviderUsage, thresholds: Thresholds): StatusMeter[] {
  const byName = new Map<string, UsageWindow>()
  for (const w of usage.windows) {
    const name = shortWindow(w.label)
    const known = byName.get(name)
    if (known === undefined || w.usedPercent > known.usedPercent) byName.set(name, w)
  }
  return [...byName].sort(([a], [b]) => windowRank(a) - windowRank(b)).map(([label, w]) => {
    const used = Math.round(w.usedPercent)
    return { label, percent: used, tone: toneFor(used, thresholds), ...(w.resetsAtMs === null ? {} : { resetsAt: w.resetsAtMs }) }
  })
}

function updated({ usage, error }: Known, now: number): StatusSection {
  const why = error === undefined ? '' : ` — ${error}`
  return { kind: 'note', muted: true, text: `Updated ${relativeTime(usage.fetchedAtMs, now)}${why}` }
}

/** The groups have a column only where the agent has any. */
function limitTable({ windows }: ProviderUsage, now: number): StatusSection {
  const grouped = windows.some((w) => w.group !== null)
  return {
    kind: 'table', columns: [...(grouped ? ['Model group'] : []), 'Limit', 'Used', 'Resets'], numericFrom: grouped ? 2 : 1,
    rows: windows.map((w) => [...(grouped ? [w.group ?? ''] : []), w.label, percent(w), resetLabel(w.resetsAtMs, now)]),
  }
}

export function meterItem({ label }: MeterAgent, known: Known, thresholds: Thresholds, now: number): Omit<StatusBarItem, 'pluginId'> {
  const { usage, error } = known
  const worst = tightest(usage)
  const reset = worst === undefined ? '' : resetLabel(worst.resetsAtMs, now)
  const text = worst === undefined ? label : `${worst.label.replace(/ limit$/i, '')} ${percent(worst)}${reset === '' ? '' : ` (${reset})`}`
  return {
    id: 'usage', icon: 'gauge', text, title: `${label} usage`, stale: error !== undefined, action: { kind: 'panel' },
    ...(worst === undefined ? {} : { short: percent(worst), meters: metersOf(usage, thresholds) }),
    tone: toneFor(Math.round(worst?.usedPercent ?? 0), thresholds),
    detail: [
      { kind: 'heading', text: `${label} Usage` },
      limitTable(usage, now),
      updated(known, now),
    ],
  }
}

export function limitsPanel({ label, command }: MeterAgent, known: Known | undefined, error: string | undefined, thresholds: Thresholds, now: number): StatusBarPanel {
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
  sections.push({ kind: 'note', muted: true, text: `As reported by \`${command}\`.` })
  return { title: `${label} Usage`, sections, refreshable: true }
}
