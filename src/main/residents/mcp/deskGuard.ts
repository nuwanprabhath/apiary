import { errorMessage } from '@shared/errors'
import { ignoreErrors } from '@shared/ignoreErrors'
import type { OfferAction } from '@shared/domain/proactive'
import { REGENT_KIND } from '@shared/domain/residents'
import type { DeskControls } from './deskControl'
import { fail, reportSpent, type ToolDeps, type ToolResult } from './toolKit'

export const NOT_CONNECTED = 'Slack is not connected on this machine.'
export const UNKNOWN_CALLER = 'This call could not be tied to a resident, so nothing was done.'
const PROACTIVE_OFF = 'Proactive mode is off, so nothing was done.'
const PROACTIVE_SLACK = 'A proactive turn does not post to Slack: offer, and Apiary reaches the owner with it.'

/** Runs `body` with the desk's controls, or says Slack is not connected. Any throw becomes an error result. */
export async function withDesk(deps: ToolDeps, body: (desk: DeskControls) => Promise<ToolResult> | ToolResult): Promise<ToolResult> {
  try {
    const desk = deps.desk?.() ?? null
    if (desk === null) return fail(NOT_CONNECTED)
    return await body(desk)
  } catch (e) {
    return fail(errorMessage(e).slice(0, 300))
  }
}

/** Whether the desk says so; a desk that cannot be read says no, and the call goes on to its own checks. */
function serves(deps: ToolDeps, ask: (slack: DeskControls['slack']) => boolean): boolean {
  return ignoreErrors(() => { const d = deps.desk?.() ?? null; return d !== null && ask(d.slack) }, 'an unreadable desk means no task authority; the gate decides') ?? false
}

/**
 * A tool that acts. In a proactive turn the gate comes first (it spends the offer it allows);
 * whatever then happens is reported on that offer, so an approval is never left `delegated`.
 */
export async function withWrite(
  deps: ToolDeps, residentId: string, action: OfferAction, offerId: string | null,
  body: (desk: DeskControls, slotId: string | null) => Promise<ToolResult> | ToolResult,
): Promise<ToolResult> {
  // Only Regent has proactive turns; no other resident is gated.
  // The kind is read whether or not the resident is still enabled: a Regent turned off mid-turn is still Regent.
  const kind = deps.residents.kindOf(residentId)
  if (kind === null) return fail(UNKNOWN_CALLER)
  if (kind !== REGENT_KIND) return withDesk(deps, (d) => body(d, null))
  // The person's task covers its own sessions, whatever the turn became (a session note can make it `note`).
  if (action.kind === 'sendToSession' && serves(deps, (s) => s.servesSession(action.sessionId, residentId))) return withDesk(deps, (d) => body(d, null))
  const origin = deps.residents.currentOrigin(residentId)
  const control = deps.proactive?.() ?? null
  if (control === null) {
    // Proactive mode is off: only a person's own request may still write.
    return origin === 'user' || origin === 'slack' ? withDesk(deps, (d) => body(d, null)) : fail(PROACTIVE_OFF)
  }
  const verdict = control.gate({ action, offerId, origin })
  if (!verdict.ok) return fail(verdict.why)
  const own = origin === 'user' || origin === 'slack'
  const held = own ? null : await control.guard(action, verdict.offerId)
  if (held !== null && !held.ok) {
    if (!held.settled) reportSpent(control, verdict.offerId, false, held.why)
    return fail(held.why)
  }
  const result = await withDesk(deps, (d) => body(d, held?.ok === true ? held.slotId : null))
  if (result.isError) held?.release()
  reportSpent(control, verdict.offerId, !result.isError, result.text)
  return result
}

/** A refusal for Regent's proactive turn, whose Slack output goes through offers and the brief (`proactiveSlack`); null otherwise. */
export function notProactive(deps: ToolDeps, residentId: string, taskId: string): ToolResult | null {
  // A post into the thread of a task the person opened and this resident serves is the task's own output, whatever opened the turn.
  if (serves(deps, (s) => s.servesTask(taskId, residentId))) return null
  if (deps.residents.kindOf(residentId) !== REGENT_KIND || deps.residents.currentOrigin(residentId) !== 'proactive') return null
  return fail(PROACTIVE_SLACK)
}
