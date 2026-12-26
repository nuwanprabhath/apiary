import { isRecord } from '@shared/guards'

/** One rate-limit window as Claude Code reports it. */
export interface WindowLimit {
  /** 0–100 */
  utilization: number
  /** ISO timestamp when the window resets, if reported. */
  resetsAt?: string
}

/** A limit on part of the plan only, such as one model's own week. */
export interface ScopedLimit extends WindowLimit {
  label: string
}

export interface Limits {
  fiveHour?: WindowLimit
  sevenDay?: WindowLimit
  /** Left out when there is none. Shown only: it does not stop the whole account. */
  scoped?: ScopedLimit[]
  fetchedAt: number
}

/** What one `/usage` run said: the limits, or that it gave none, with the version that ran. */
export type UsageReport =
  | { kind: 'limits'; limits: Limits }
  | { kind: 'none'; version: string | null }

const GROUP_LABEL: Record<string, string> = { session: '5-hour', weekly: '7-day' }

const wordsIn = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

function limitWindow(entry: Record<string, unknown>): WindowLimit | null {
  if (typeof entry.percent !== 'number' || !Number.isFinite(entry.percent)) return null
  const resetsAt = wordsIn(entry.resets_at)
  return {
    utilization: Math.max(0, Math.min(100, entry.percent)),
    ...(resetsAt !== null && Number.isFinite(Date.parse(resetsAt)) ? { resetsAt } : {}),
  }
}

/** What a limit covers, in words; null when the program gives none a person could read. */
function scopeName(scope: unknown): string | null {
  if (!isRecord(scope)) return null
  const named = (v: unknown): string | null => wordsIn(isRecord(v) ? v.display_name : v)
  return named(scope.model) ?? named(scope.surface)
}

/**
 * The limits in a `usage_report.rate_limits` object, or null when it holds none that can be read.
 * A kind this build does not know is shown when it names its scope, and ignored otherwise.
 */
export function parseRateLimits(rateLimits: unknown, fetchedAt: number): Limits | null {
  const entries: unknown[] = isRecord(rateLimits) && Array.isArray(rateLimits.limits) ? rateLimits.limits : []
  const out: Limits = { fetchedAt }
  const scoped: ScopedLimit[] = []
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const limit = limitWindow(entry)
    if (limit === null) continue
    if (entry.kind === 'session') { out.fiveHour = limit; continue }
    if (entry.kind === 'weekly_all') { out.sevenDay = limit; continue }
    const name = scopeName(entry.scope)
    if (name === null) continue
    const group = GROUP_LABEL[wordsIn(entry.group) ?? '']
    scoped.push({ label: group === undefined ? name : `${group} ${name}`, ...limit })
  }
  if (scoped.length > 0) out.scoped = scoped
  return out.fiveHour === undefined && out.sevenDay === undefined && scoped.length === 0 ? null : out
}

/** One message of the program's output (not a transcript's), or null for anything else a shell printed. */
function printedMessage(printed: string): Record<string, unknown> | null {
  if (!printed.startsWith('{')) return null
  try {
    const parsed: unknown = JSON.parse(printed)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Reads the `stream-json` output of a `/usage` run; a login profile may have printed around it. */
export function parseUsageOutput(stdout: string, fetchedAt: number): UsageReport {
  let version: string | null = null
  for (const line of stdout.split('\n')) {
    const message = printedMessage(line.trim())
    if (message === null) continue
    if (message.type === 'system') version = wordsIn(message.claude_code_version) ?? version
    if (message.type !== 'assistant' || !isRecord(message.usage_report)) continue
    const limits = parseRateLimits(message.usage_report.rate_limits, fetchedAt)
    if (limits !== null) return { kind: 'limits', limits }
  }
  return { kind: 'none', version }
}
