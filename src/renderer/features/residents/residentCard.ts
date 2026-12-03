import { WAITING_FOR_OK, type ResidentProgress, type ResidentSchedule, type ResidentStatus } from '@shared/domain/residents'
import { clockText, dayClock, nextChange } from '@shared/residentSchedule'

/** One labelled line of the badge's hover card. */
export interface CardLine {
  label: 'Now' | 'Needs you' | 'To finish' | 'Checks' | 'Digest' | 'Setup'
  text: string
}

/** Each line's test id after `resident-hover-`: one word, so a selector can name it. */
export const CARD_LINE_ID: Record<CardLine['label'], string> = {
  Now: 'now', 'Needs you': 'needs', 'To finish': 'to-finish', Checks: 'checks', Digest: 'digest', Setup: 'setup',
}

/** "Every 15 min · next at 14:45", "Every 15 min · next on Mon 09:15", or "Running a check now". */
function checksText(cycle: NonNullable<ResidentStatus['cycle']>, now: Date): string {
  if (cycle.running) return 'Running a check now'
  if (cycle.paused === 'consent') return 'Paused: needs your OK in Settings → Privacy'
  const every = `Every ${String(cycle.everyMinutes)} min`
  if (cycle.nextAt === null) return every
  const at = new Date(cycle.nextAt)
  const when = clockText(at, now)
  return `${every} · ${when === dayClock(at) ? `next on ${when}` : `next at ${when}`}`
}

/** "under a minute", "3 min", "2 h", for how long the rest of a step should take. */
export function etaText(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 90) return `${String(minutes)} min`
  return `${String(Math.round(minutes / 60))} h`
}

/** What the pill puts beside the step's words: "120/420 · 3 min left", or the count alone before there is a pace. */
export function progressCount(p: ResidentProgress): string {
  const count = `${String(p.done)}/${String(p.total)}`
  return p.etaMs === null ? count : `${count} · ${etaText(p.etaMs)} left`
}

/** How full the pill's bar is, 0 to 100. */
export const progressPercent = (p: ResidentProgress): number => Math.min(100, Math.max(0, Math.round((p.done / p.total) * 100)))

function nowText(resident: ResidentStatus, schedule: ResidentSchedule | null, now: Date): string {
  const p = resident.progress
  if (resident.state === 'working' && p !== null) {
    return `${p.label}: ${String(p.done)} of ${String(p.total)}${p.etaMs === null ? '' : `, about ${etaText(p.etaMs)} left`}`
  }
  if (resident.state === 'working') return resident.activity ?? 'Working…'
  if (resident.state === 'idle') return 'Idle'
  if (!resident.enabled) return 'Asleep (turned off)'
  const back = schedule === null ? null : nextChange(schedule, now)
  return back === null ? 'Asleep (off duty)' : `Asleep (off duty until ${dayClock(back)})`
}

/** What the card says under the name and blurb, in order; a line with nothing to say is left out. */
export function residentCardLines(resident: ResidentStatus, schedule: ResidentSchedule | null, now: Date): CardLine[] {
  const lines: CardLine[] = [{ label: 'Now', text: nowText(resident, schedule, now) }]
  const waiting = resident.permissions.length
  if (resident.attention !== null) lines.push({ label: 'Needs you', text: resident.attention.summary })
  else if (waiting > 0) lines.push({ label: 'Needs you', text: `${String(waiting)} · ${WAITING_FOR_OK}` })
  if (resident.pending !== null) lines.push({ label: 'To finish', text: `${resident.pending.summary}: ${resident.pending.items.join(', ')}` })
  if (resident.cycle !== null) lines.push({ label: 'Checks', text: checksText(resident.cycle, now) })
  if (resident.digest !== null) lines.push({ label: 'Digest', text: `${String(resident.digest.done)} of ${String(resident.digest.total)}` })
  if (resident.setupNeeded !== null) lines.push({ label: 'Setup', text: resident.setupNeeded })
  return lines
}
