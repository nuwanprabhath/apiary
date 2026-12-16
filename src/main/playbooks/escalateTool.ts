import { ESCALATION_DETAIL_MAX, ESCALATION_KINDS, ESCALATION_OPTION_MAX, ESCALATION_OPTIONS_MAX, ESCALATION_SUMMARY_MAX, ESCALATION_URGENCIES, parseEscalationInput, type EscalationInput } from '@shared/domain/escalation'
import { isRecord } from '@shared/guards'
import type { McpTool } from '../mcp/httpServer'

export const ESCALATE_TOOL_NAME = 'escalate_to_regent'

/** Stores an escalation and hands it to Regent; the answer is the tool's text. `key` is the token's caller. */
export type Escalate = (from: { sessionId: string; key: string }, input: EscalationInput) => string

export const ESCALATE_TOOL: McpTool = {
  name: ESCALATE_TOOL_NAME,
  description: 'Reach the owner through Regent, their chief of staff, who decides whether and how to involve them: a question, a blocker, a decision you need, work that is done, or something they should know. The answer arrives later as a message from Regent.',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: [...ESCALATION_KINDS] },
      urgency: { type: 'string', enum: [...ESCALATION_URGENCIES], description: 'Defaults to normal.' },
      summary: { type: 'string', maxLength: ESCALATION_SUMMARY_MAX, description: 'One or two sentences.' },
      detail: { type: 'string', maxLength: ESCALATION_DETAIL_MAX },
      options: { type: 'array', maxItems: ESCALATION_OPTIONS_MAX, items: { type: 'string', maxLength: ESCALATION_OPTION_MAX }, description: 'The choices, when you ask for a decision.' },
      deadline: { type: 'string', description: 'ISO time by which an answer is useful; no offset means local time.' },
      blocked: { type: 'boolean', description: 'True when you are waiting for the answer, false when you carry on.' },
    },
    required: ['kind', 'summary', 'blocked'],
  },
}

/** Runs the tool for the session the token was issued to; never reads a session id from the arguments. */
export function callEscalateTool(escalate: Escalate, who: { sessionId: string | null; key: string }, params: Record<string, unknown>): Record<string, unknown> {
  const reply = (text: string, isError = false): Record<string, unknown> => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) })
  const input = parseEscalationInput(isRecord(params.arguments) ? params.arguments : {})
  if (typeof input === 'string') return reply(input, true)
  if (who.sessionId === null) return reply('This session has no id yet: try again after its first reply.', true)
  return reply(escalate({ sessionId: who.sessionId, key: who.key }, input))
}
