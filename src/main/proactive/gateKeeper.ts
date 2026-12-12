import type { ActionGroup, GatedCall, GroupMode, LearnedRule } from '@shared/domain/proactive'
import { allows } from './gate'
import type { ProactiveService } from './proactiveService'

/** The tool-side gate: an approval is spent by the call it allows (compare-and-set to `delegated`). */
export function gateAndConsume(
  call: GatedCall, service: ProactiveService, rules: readonly LearnedRule[], modes: Record<ActionGroup, GroupMode>, ctx: { routineAllowsInvestigate: boolean },
): { ok: true } | { ok: false; why: string } {
  const verdict = allows(call, service.offers.all(), rules, modes, ctx)
  if (!verdict.ok) return verdict
  if (verdict.via === 'offer' && call.offerId !== null) {
    const t = service.apply(call.offerId, { kind: 'delegated' })
    if (!t.found || t.offer.state !== 'delegated') return { ok: false, why: 'This offer was already used.' }
  }
  return { ok: true }
}
