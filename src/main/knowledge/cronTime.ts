/** One field's values, or null for a form not known here (a name such as `MON`, an out-of-range number). */
function fieldValues(field: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>()
  for (const part of field.split(',')) {
    const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (m === null) return null
    const step = m[3] === undefined ? 1 : Number(m[3])
    const from = m[1] === undefined ? min : Number(m[1])
    // `5/10` runs from 5 to the end; a bare `5` is only itself.
    const single = m[1] !== undefined && m[2] === undefined && m[3] === undefined
    const to = single ? from : m[2] === undefined ? max : Number(m[2])
    if (step < 1 || from < min || to > max || from > to) return null
    for (let v = from; v <= to; v += step) out.add(v)
  }
  return out
}

const DAYS_AHEAD = 366

/**
 * The first time after `afterMs` that a five-field cron expression matches, in local time as Claude
 * Code reads it; null when the expression is not understood or matches nothing within a year.
 */
export function nextCronTime(cron: string, afterMs: number): number | null {
  const fields = cron.trim().split(/\s+/)
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  if (fields.length !== 5 || minute === undefined || hour === undefined || dayOfMonth === undefined || month === undefined || dayOfWeek === undefined) return null
  const minutes = fieldValues(minute, 0, 59)
  const hours = fieldValues(hour, 0, 23)
  const days = fieldValues(dayOfMonth, 1, 31)
  const months = fieldValues(month, 1, 12)
  const weekdays = fieldValues(dayOfWeek, 0, 7)
  if (minutes === null || hours === null || days === null || months === null || weekdays === null) return null
  if (weekdays.has(7)) weekdays.add(0)
  const dayMatches = (d: Date): boolean => {
    const inMonth = days.has(d.getDate())
    const inWeek = weekdays.has(d.getDay())
    // Cron's rule: with both restricted, either one is enough.
    return dayOfMonth !== '*' && dayOfWeek !== '*' ? inMonth || inWeek : inMonth && inWeek
  }
  const start = new Date(afterMs)
  for (let ahead = 0; ahead <= DAYS_AHEAD; ahead++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + ahead)
    if (!months.has(day.getMonth() + 1) || !dayMatches(day)) continue
    for (const h of [...hours].sort((a, b) => a - b)) {
      for (const m of [...minutes].sort((a, b) => a - b)) {
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()
        if (at > afterMs) return at
      }
    }
  }
  return null
}
