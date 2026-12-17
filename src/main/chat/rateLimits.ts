import { isRecord } from '@shared/guards'
import type { Line } from './protocol'

/** One limit window as claude reports it: use in percent (0–100), and when it resets. */
export interface ReportedWindow { utilization: number; resetsAt?: string }

/** The account's limits as a running claude last saw them. */
export interface ReportedLimits { fiveHour?: ReportedWindow; sevenDay?: ReportedWindow }

function reportedWindow(w: unknown): ReportedWindow | undefined {
  if (!isRecord(w) || typeof w.utilization !== 'number' || !Number.isFinite(w.utilization)) return undefined
  const utilization = Math.max(0, Math.min(100, Math.round(w.utilization * 1000) / 10))
  return typeof w.resetsAt === 'number' && Number.isFinite(w.resetsAt)
    ? { utilization, resetsAt: new Date(w.resetsAt * 1000).toISOString() }
    : { utilization }
}

/**
 * The limits in a `rate_limit_event`, which claude prints on each turn in stream-json mode: the
 * 5-hour and 7-day windows' use as a fraction and their reset in Unix seconds, under
 * `rate_limit_info.unifiedWindows` (measured on 2.1.341). Null for any other line, or one with neither window.
 */
export function rateLimitsOf(line: Line): ReportedLimits | null {
  if (line.type !== 'rate_limit_event' || !isRecord(line.rate_limit_info)) return null
  const windows = line.rate_limit_info.unifiedWindows
  if (!isRecord(windows)) return null
  const fiveHour = reportedWindow(windows.five_hour)
  const sevenDay = reportedWindow(windows.seven_day)
  if (fiveHour === undefined && sevenDay === undefined) return null
  return { ...(fiveHour !== undefined ? { fiveHour } : {}), ...(sevenDay !== undefined ? { sevenDay } : {}) }
}
