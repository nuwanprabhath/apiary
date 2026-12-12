import type { HoursWindow } from '@shared/settings/proactiveSettings'

const mins = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

export const localDate = (at: Date): string =>
  `${String(at.getFullYear())}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

/** A window ending at or before its start crosses midnight and belongs to its start's day. */
export function inWindow(w: HoursWindow, at: Date): boolean {
  const m = at.getHours() * 60 + at.getMinutes()
  const s = mins(w.start)
  const e = mins(w.end)
  if (e > s) return w.days.includes(at.getDay()) && m >= s && m < e
  const yesterday = (at.getDay() + 6) % 7
  return (w.days.includes(at.getDay()) && m >= s) || (w.days.includes(yesterday) && m < e)
}

export function inQuiet(q: { start: string; end: string }, at: Date): boolean {
  return inWindow({ days: [0, 1, 2, 3, 4, 5, 6], start: q.start, end: q.end }, at)
}
