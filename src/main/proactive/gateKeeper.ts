import type { ActionGroup, GatedCall, GroupMode, LearnedRule } from '@shared/domain/proactive'
import { allows } from './gate'
import type { ProactiveService } from './proactiveService'

export type Spent = { ok: true; offerId: string | null } | { ok: false; why: string }

/** The tool-side gate: an approval is spent by the call it allows (compare-and-set to `delegated`). */
export function gateAndConsume(
  call: GatedCall, service: ProactiveService, rules: readonly LearnedRule[], modes: Record<ActionGroup, GroupMode>, ctx: { routineAllowsInvestigate: boolean },
): Spent {
  const verdict = allows(call, service.offers.all(), rules, modes, ctx)
  if (!verdict.ok) return verdict
  if (verdict.via !== 'offer' || call.offerId === null) return { ok: true, offerId: null }
  return spendApproval(service, call.offerId) ? { ok: true, offerId: call.offerId } : { ok: false, why: 'This offer was already used.' }
}

/** True only when this call moved the offer from approved to delegated. */
export function spendApproval(service: ProactiveService, offerId: string): boolean {
  const before = service.offers.get(offerId)
  const t = service.apply(offerId, { kind: 'delegated' })
  return before !== null && t.found && t.offer !== before && t.offer.state === 'delegated'
}
