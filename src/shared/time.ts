/**
 * Format a duration in milliseconds as a human-readable string: `45s`, `3m 12s`, `2h 5m 3s`.
 * For durations in hours, omits trailing zero values (e.g., `1h` not `1h 0m 0s`).
 */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const parts: string[] = []
  if (h > 0) parts.push(`${h}h`)
  if (m > 0) parts.push(`${m}m`)
  if (s > 0 || parts.length === 0) parts.push(`${s}s`)
  return parts.join(' ')
}

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }

/**
 * When a message was sent, short: the time today ("10:29 AM"), the day and time earlier this year
 * ("Oct 9, 10:29 AM"), with the year for an earlier one. `locale` is the user's by default; the
 * locale decides 12 or 24 hours.
 */
export function formatMessageTime(ms: number, now: number = Date.now(), locale?: string): string {
  const at = new Date(ms)
  const today = new Date(now)
  if (at.toDateString() === today.toDateString()) return at.toLocaleTimeString(locale, TIME)
  const sameYear = at.getFullYear() === today.getFullYear()
  return at.toLocaleString(locale, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), ...TIME })
}

export function formatMessageDateTime(ms: number, locale?: string): string {
  return new Date(ms).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'medium' })
}


/** A day as people write it in Settings: "14 Dec 2026". */
export function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** A day in milliseconds, as a duration (not a calendar day across a clock change). */
export const DAY_MS = 24 * 60 * 60 * 1000

const pad = (n: number): string => String(n).padStart(2, '0')
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function offsetText(at: Date): string {
  const east = -at.getTimezoneOffset()
  const abs = Math.abs(east)
  return `${east < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/**
 * A moment as an agent should read it: local wall time with its offset and weekday,
 * "2026-12-15 17:34 +10:30 Tue". Agents shown bare UTC ("07:04Z") convert the hour and get the day wrong.
 */
export function agentTime(ms: number): string {
  const at = new Date(ms)
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  return `${day} ${pad(at.getHours())}:${pad(at.getMinutes())} ${offsetText(at)} ${WEEKDAY[at.getDay()]}`
}

/** The line that tells an agent what time it is where the user is. */
export function agentClock(now: number): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return `now: ${agentTime(now)} (${zone}; speak to the user in this local time)`
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/

/** Rewrites every ISO timestamp string inside parsed JSON into {@link agentTime}; other values are unchanged. */
export function localizeTimes(value: unknown): unknown {
  if (typeof value === 'string') return ISO_UTC.test(value) ? agentTime(Date.parse(value)) : value
  if (Array.isArray(value)) return value.map(localizeTimes)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localizeTimes(v)]))
  }
  return value
}
