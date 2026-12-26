/** The plan limits of OpenCode's own Console. Another provider's limits are not known to OpenCode, which is not the same as none used. Pure. */
import type { UsageWindow } from '@shared/domain/provider'
import { clamp, isFiniteNumber, isRecord } from '@shared/guards'
import { jsonPrinted } from './fields'

export type OpenCodeLimits =
  /** `unread`: how many of its limits Apiary could not read. */
  | { kind: 'limits'; windows: UsageWindow[]; unread: number }
  /** Nobody is signed in to the Console, so there is nothing to show. */
  | { kind: 'none' }
  | { kind: 'unreadable' }

const GO_WINDOWS = [['rolling', 'Rolling limit'], ['weekly', 'Weekly limit'], ['monthly', 'Monthly limit']] as const

/** `out` is what `opencode api GET /api/experimental/usage/limits` printed. */
export function readOpenCodeLimits(out: string): OpenCodeLimits {
  const body = jsonPrinted(out)
  if (!isRecord(body) || !('data' in body)) return { kind: 'unreadable' }
  const { data } = body
  if (data === null) return { kind: 'none' }
  if (!isRecord(data)) return { kind: 'unreadable' }
  const go = isRecord(data.go) ? data.go : {}
  const windows = GO_WINDOWS.flatMap(([key, label]): UsageWindow[] => {
    const sent = go[key]
    if (!isRecord(sent) || !isFiniteNumber(sent.percent)) return []
    return [{ group: 'OpenCode Go', label, usedPercent: clamp(sent.percent, 0, 100), resetsAtMs: isFiniteNumber(sent.resetsAt) ? sent.resetsAt : null }]
  })
  const sentWindows = Object.values(go).filter((w) => w !== null).length + (data.go !== undefined && data.go !== null && !isRecord(data.go) ? 1 : 0)
  // What a budget looks like is not documented.
  const budgets = Array.isArray(data.budgets) ? data.budgets.length : 0
  const unread = sentWindows - windows.length + budgets
  return windows.length === 0 && unread === 0 ? { kind: 'none' } : { kind: 'limits', windows, unread }
}
