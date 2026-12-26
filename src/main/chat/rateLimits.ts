import type { TurnEnd } from '@shared/domain/chat'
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

/** When the window that refused a request resets, from a `rate_limit_event`; null when none did. */
function refusedUntil(info: Record<string, unknown>): number | null {
  const windows = isRecord(info.unifiedWindows) ? info.unifiedWindows : {}
  const named = typeof info.rateLimitType === 'string' ? windows[info.rateLimitType] : undefined
  const refused = [...(info.status === 'rejected' ? [info, named] : []), ...Object.values(windows).filter((w) => isRecord(w) && w.status === 'rejected')]
  const resets = refused.flatMap((w) => (isRecord(w) && typeof w.resetsAt === 'number' && Number.isFinite(w.resetsAt) ? [w.resetsAt * 1000] : []))
  return resets.length === 0 ? null : Math.max(...resets)
}

const limitSentence = (message: unknown): string | null => {
  const content = isRecord(message) && Array.isArray(message.content) ? message.content : []
  return content.flatMap((b) => (isRecord(b) && typeof b.text === 'string' ? [b.text] : [])).join('\n') || null
}

/**
 * The end of a turn a usage limit stopped. claude says it in an assistant message with `error`
 * "rate_limit" and ends the turn as any other; when the limit lifts is in the event beside it.
 */
export class LimitedTurn {
  private resetsAtMs: number | null = null
  private refused: { error: string | null } | null = null

  read(line: Line): void {
    if (line.type === 'rate_limit_event' && isRecord(line.rate_limit_info)) this.resetsAtMs = refusedUntil(line.rate_limit_info)
    // A subagent's own refusal does not end this conversation's turn.
    if (line.type === 'assistant' && !line.parent_tool_use_id) this.refused = line.error === 'rate_limit' ? { error: limitSentence(line.message) } : null
  }

  /** Asked once, at the turn's `result`. */
  take(): TurnEnd | null {
    const { refused, resetsAtMs } = this
    this.refused = null
    return refused === null ? null : { reason: 'quota', error: refused.error, resetsAtMs }
  }
}
