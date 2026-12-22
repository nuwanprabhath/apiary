import { agentTime } from '@shared/time'
import { fenceLine, titleShown } from '@shared/text'
import type { Escalation } from '@shared/domain/escalation'
import { fail, ok, text, tool, type EscalationControl, type Tool, type ToolDeps } from './toolKit'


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
    name: 'list_escalations', capability: 'sessions.drive',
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
      const title = titleShown(r.title)
      if (typeof r.how === 'object' && 'blocked' in r.how) return ok(`Answered; queued behind a waiting prompt in "${title}": ${r.how.blocked}. Answer it with answer_prompt first.`)
      if (r.how === 'queued') return ok(`Answered; "${title}" is busy and takes it after the current turn.`)
      return ok(r.how === 'sent'
        ? `Answered; sent to "${title}".`
        : `Answered; typed into the terminal of "${title}". It is mid-turn, so Claude takes the message in when that turn ends.`)
    },
  }),
]
