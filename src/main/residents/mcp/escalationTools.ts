import { agentTime } from '@shared/time'
import { fenceLine } from '@shared/text'
import type { Escalation } from '@shared/domain/escalation'
import { fail, ok, text, tool, type Tool, type ToolDeps } from './toolKit'

/** What Regent's escalation tools reach; `main/escalations/` implements it, so `residents/` never imports it. */
export interface EscalationControl {
  list(status: 'open' | 'answered' | 'all'): Escalation[]
  /** Delivers to the session that asked and marks it answered; a refusal says why (unknown id, not open). */
  answer(id: string, text: string): Promise<{ ok: true; how: 'sent' | 'queued'; title: string } | { ok: false; why: string }>
}

const ANSWER_MAX = 20000
const STATUSES = ['open', 'answered', 'all'] as const

const line = (e: Escalation): string => {
  const when = agentTime(Date.parse(e.createdAt))
  const due = e.deadline === null ? '' : ` · due ${agentTime(Date.parse(e.deadline))}`
  const mark = e.blocked && e.status === 'open' ? ' · BLOCKED' : ''
  return `- ${e.id} (${e.status}) · session ${e.sessionId} · ${e.kind}, ${e.urgency}${mark}${due} · ${when}: ${fenceLine(e.summary, 300)}`
}

function control(deps: ToolDeps): EscalationControl | null { return deps.escalations?.() ?? null }

/**
 * Regent's two escalation tools. `answer_escalation` is a reply, not a new action: it reaches only
 * the session that asked, only while that escalation is open, so it needs neither the proactive
 * gate (`withWrite`) nor a widened turn guard.
 */
export const ESCALATION_TOOLS: Tool[] = [
  tool<{ status: 'open' | 'answered' | 'all' }>({
    name: 'list_escalations', capability: 'sessions.read',
    description: 'The escalations worker sessions sent you (escalate_to_regent): id, session, kind, urgency, whether the session is blocked, summary. Defaults to the open ones; they survive your restarts.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: [...STATUSES] } } },
    parse: (a) => {
      const status = a.status === undefined ? 'open' : STATUSES.find((s) => s === a.status)
      return status === undefined ? `status is one of ${STATUSES.join(', ')}.` : { status }
    },
    run: (a, _c, deps) => {
      const c = control(deps)
      if (c === null) return fail('Escalations are not available.')
      const list = c.list(a.status)
      return ok(list.length === 0 ? 'No escalations.' : list.map(line).join('\n'))
    },
  }),
  tool<{ id: string; text: string }>({
    name: 'answer_escalation', capability: 'sessions.drive',
    description: 'Answer an open escalation: your text is delivered to the session that asked, as "[Regent, re escalation <id>] <text>", and the escalation is marked answered. It reaches only that session, and an escalation can be answered once.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] },
    parse: (a) => {
      const id = text(a.id, 80)
      const body = text(a.text, ANSWER_MAX)
      if (id === null) return 'id is the escalation id from the [Session escalation <id>, …] message or list_escalations.'
      return body === null ? `text is 1 to ${String(ANSWER_MAX)} characters.` : { id, text: body }
    },
    run: async (a, _c, deps) => {
      const c = control(deps)
      if (c === null) return fail('Escalations are not available.')
      const r = await c.answer(a.id, a.text)
      if (!r.ok) return fail(r.why)
      return ok(r.how === 'sent'
        ? `Answered; sent to ${r.title}.`
        : `Answered; typed into ${r.title}'s terminal. It is mid-turn, so Claude takes the message in when that turn ends.`)
    },
  }),
]
