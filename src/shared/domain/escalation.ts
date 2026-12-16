import { isRecord } from '../guards'

/** What a worker session escalates to Regent (`escalate_to_regent`), and what the store keeps of it. */
export const ESCALATION_KINDS = ['question', 'blocker', 'decision', 'done', 'fyi'] as const
export const ESCALATION_URGENCIES = ['low', 'normal', 'high'] as const
export type EscalationKind = (typeof ESCALATION_KINDS)[number]
export type EscalationUrgency = (typeof ESCALATION_URGENCIES)[number]
export type EscalationStatus = 'open' | 'answered' | 'withdrawn'

export const ESCALATION_SUMMARY_MAX = 300
export const ESCALATION_DETAIL_MAX = 4000
export const ESCALATION_OPTIONS_MAX = 6
export const ESCALATION_OPTION_MAX = 200

export interface EscalationInput {
  kind: EscalationKind
  urgency: EscalationUrgency
  summary: string
  detail: string | null
  options: string[]
  /** ISO time (UTC); null when none was given. */
  deadline: string | null
  blocked: boolean
}

export interface Escalation extends EscalationInput {
  id: string
  sessionId: string
  sessionTitle: string
  createdAt: string
  status: EscalationStatus
  answer: string | null
  answeredAt: string | null
}

const trimmed = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : null)

/** The input from a tool call's arguments, or a sentence saying what is wrong. A deadline without an offset is read as local time. */
export function parseEscalationInput(a: Record<string, unknown>): EscalationInput | string {
  const kind = ESCALATION_KINDS.find((k) => k === a.kind)
  const urgency = a.urgency === undefined ? 'normal' : ESCALATION_URGENCIES.find((u) => u === a.urgency)
  const summary = trimmed(a.summary, ESCALATION_SUMMARY_MAX)
  if (kind === undefined) return `kind is one of ${ESCALATION_KINDS.join(', ')}.`
  if (urgency === undefined) return `urgency is one of ${ESCALATION_URGENCIES.join(', ')}.`
  if (summary === null) return `summary is 1 to ${String(ESCALATION_SUMMARY_MAX)} characters.`
  const detail = a.detail === undefined || a.detail === null ? null : trimmed(a.detail, ESCALATION_DETAIL_MAX)
  if (a.detail !== undefined && a.detail !== null && detail === null) return `detail is 1 to ${String(ESCALATION_DETAIL_MAX)} characters when given.`
  const raw = a.options === undefined ? [] : a.options
  if (!Array.isArray(raw) || raw.length > ESCALATION_OPTIONS_MAX) return `options is at most ${String(ESCALATION_OPTIONS_MAX)} strings.`
  const options = raw.map((o) => trimmed(o, ESCALATION_OPTION_MAX))
  if (options.some((o) => o === null)) return `each option is 1 to ${String(ESCALATION_OPTION_MAX)} characters.`
  let deadline: string | null = null
  if (a.deadline !== undefined && a.deadline !== null) {
    const at = typeof a.deadline === 'string' ? new Date(a.deadline) : new Date(Number.NaN)
    if (Number.isNaN(at.getTime())) return 'deadline is an ISO time like 2026-12-18T17:00 (no offset means local time).'
    deadline = at.toISOString()
  }
  if (a.blocked !== undefined && typeof a.blocked !== 'boolean') return 'blocked is true or false.'
  return { kind, urgency, summary, detail, options: options.filter((o): o is string => o !== null), deadline, blocked: a.blocked === true }
}

/** One stored escalation, or null when the entry is damaged. */
export function parseEscalation(v: unknown): Escalation | null {
  if (!isRecord(v)) return null
  const input = parseEscalationInput(v)
  const status = (['open', 'answered', 'withdrawn'] as const).find((s) => s === v.status)
  if (typeof input === 'string' || status === undefined) return null
  if (typeof v.id !== 'string' || typeof v.sessionId !== 'string' || typeof v.createdAt !== 'string') return null
  return {
    ...input, id: v.id, sessionId: v.sessionId, createdAt: v.createdAt, status,
    sessionTitle: typeof v.sessionTitle === 'string' ? v.sessionTitle : '',
    answer: typeof v.answer === 'string' ? v.answer : null,
    answeredAt: typeof v.answeredAt === 'string' ? v.answeredAt : null,
  }
}
