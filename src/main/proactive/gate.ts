import type { ActionGroup, GatedCall, GroupMode, LearnedRule, Offer, OfferAction } from '@shared/domain/proactive'

export type GateResult = { ok: true; via: 'offer' | 'rule' | 'reactive' } | { ok: false; why: string }

function groupOf(a: OfferAction): ActionGroup {
  switch (a.kind) {
    case 'ciJob': return 'ciWrite'
    case 'startSession': return a.investigate ? 'investigate' : 'startWork'
    case 'askResident': return 'nudgeSession'
    case 'sendToSession': return 'nudgeSession'
  }
}

/** A start's worktree is how it is made, not what it does: only the folder, message and kind of start must match. */
function sameAction(a: OfferAction, b: OfferAction): boolean {
  if (a.kind === 'startSession' && b.kind === 'startSession') return a.folderId === b.folderId && a.message === b.message && a.investigate === b.investigate
  return JSON.stringify(a) === JSON.stringify(b)
}
const projectOf = (a: OfferAction): string | undefined => (a.kind === 'ciJob' ? a.project : undefined)
const folderOf = (a: OfferAction): string | undefined => (a.kind === 'startSession' ? a.folderId : undefined)

function ruleCovers(r: LearnedRule, a: OfferAction): boolean {
  if (r.mode !== 'act' || r.group !== groupOf(a)) return false
  if (r.scope.project !== undefined && r.scope.project !== projectOf(a)) return false
  if (r.scope.folderId !== undefined && r.scope.folderId !== folderOf(a)) return false
  return true
}

const REFUSED = 'Not allowed without a yes. Call offer with this action as a choice; it runs once the user approves.'

/** Whether a write may run now. Only a proactive turn is gated; a person's own request is not. */
export function allows(call: GatedCall, offers: readonly Offer[], rules: readonly LearnedRule[], modes: Record<ActionGroup, GroupMode>, ctx: { routineAllowsInvestigate: boolean }): GateResult {
  if (call.origin !== 'proactive') return { ok: true, via: 'reactive' }
  const group = groupOf(call.action)
  if (modes[group] === 'off') return { ok: false, why: `${group} is switched off in Settings → Regent → Proactive.` }
  if (call.offerId !== null) {
    const o = offers.find((x) => x.id === call.offerId)
    const chosen = o?.chosen ?? null
    const choice = o !== undefined && chosen !== null ? o.choices[chosen] : undefined
    if (o !== undefined && (o.state === 'approved' || o.state === 'delegated') && choice !== undefined && sameAction(choice, call.action)) {
      return { ok: true, via: 'offer' }
    }
    return { ok: false, why: `Offer ${call.offerId} is not approved for this action. ${REFUSED}` }
  }
  if (group === 'investigate' && ctx.routineAllowsInvestigate) return { ok: true, via: 'rule' }
  if (modes[group] === 'act' || rules.some((r) => ruleCovers(r, call.action))) return { ok: true, via: 'rule' }
  return { ok: false, why: REFUSED }
}
