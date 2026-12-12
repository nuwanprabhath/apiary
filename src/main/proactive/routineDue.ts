import type { Routine } from '@shared/domain/proactive'

const ROUTINE_MISSED_AFTER_MS = 2 * 3_600_000

const routineTimeOn = (r: Routine, day: Date, offset = 0): Date => {
  const [h, m] = r.time.split(':').map(Number)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset, h, m)
}

export function nextRun(r: Routine, after: Date): Date | null {
  if (!r.enabled || r.days.length === 0) return null
  for (let i = 0; i < 8; i += 1) {
    const d = routineTimeOn(r, after, i)
    if (r.days.includes(d.getDay()) && d.getTime() > after.getTime()) return d
  }
  return null
}

/** The run at or before `now` on its own day, or null. */
export function lastSlot(r: Routine, now: Date): Date | null {
  if (!r.enabled) return null
  const today = routineTimeOn(r, now)
  return r.days.includes(today.getDay()) && today.getTime() <= now.getTime() ? today : null
}

export function dueRoutines(routines: Routine[], lastRun: Record<string, number>, now: Date): { due: Routine[]; missed: Routine[] } {
  const due: Routine[] = []
  const missed: Routine[] = []
  for (const r of routines) {
    const slot = lastSlot(r, now)
    if (slot === null || (lastRun[r.id] ?? 0) >= slot.getTime()) continue
    if (now.getTime() - slot.getTime() > ROUTINE_MISSED_AFTER_MS) missed.push(r)
    else due.push(r)
  }
  return { due, missed }
}
