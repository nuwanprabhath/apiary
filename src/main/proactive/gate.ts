import type { ActionGroup, GatedCall, GroupMode, LearnedRule, Offer, OfferAction, RuleScope } from '@shared/domain/proactive'

export type GateResult = { ok: true; via: 'offer' | 'rule' | 'reactive' } | { ok: false; why: string }

export function groupOf(a: OfferAction): ActionGroup {
  switch (a.kind) {
    case 'ciJob': return 'ciWrite'
    case 'startSession': return a.investigate ? 'investigate' : 'startWork'
    case 'askResident': return 'nudgeSession'
    case 'sendToSession': return 'nudgeSession'
  }
}

/** Field by field per kind. A call naming a worktree needs an action that names the same one. */
function sameAction(a: OfferAction, b: OfferAction): boolean {
  switch (a.kind) {
    case 'ciJob': return b.kind === 'ciJob' && a.op === b.op && a.project === b.project && a.jobId === b.jobId
    case 'askResident': return b.kind === 'askResident' && a.residentId === b.residentId && a.message === b.message
    case 'sendToSession':
      return b.kind === 'sendToSession' && a.sessionId === b.sessionId && a.message === b.message && (a.resumeFirst ?? false) === (b.resumeFirst ?? false)
    case 'startSession': {
      if (b.kind !== 'startSession') return false
      const sameTree = a.worktree === undefined || b.worktree === undefined
        ? a.worktree === b.worktree
        : a.worktree.name === b.worktree.name && a.worktree.branch === b.worktree.branch
      return a.folderId === b.folderId && a.message === b.message && a.investigate === b.investigate && sameTree
    }
  }
}
const ciProjectOf = (a: OfferAction): string | undefined => (a.kind === 'ciJob' ? a.project : undefined)
const folderOf = (a: OfferAction): string | undefined => (a.kind === 'startSession' ? a.folderId : undefined)

/**
 * Whether a rule's scope lets a direct call through, one entry per scope key, so a key added to
 * `RuleScope` does not compile until it says how a call is matched. Job name and failure kind are
 * known only to the engine, which checks them on offers; nothing reads a schedule.
 */
const SCOPE_ON_CALL: Record<keyof RuleScope, (s: RuleScope, a: OfferAction) => boolean> = {
  project: (s, a) => s.project === undefined || s.project === ciProjectOf(a),
  folderId: (s, a) => s.folderId === undefined || s.folderId === folderOf(a),
  jobPattern: (s) => s.jobPattern === undefined,
  failureKind: (s) => s.failureKind === undefined,
  scheduleId: (s) => s.scheduleId === undefined,
}

function ruleCovers(r: LearnedRule, a: OfferAction): boolean {
  if (r.mode !== 'act' || r.group !== groupOf(a)) return false
  return Object.values(SCOPE_ON_CALL).every((matches) => matches(r.scope, a))
}

const REFUSED = 'Not allowed without a yes. Call offer with this action as a choice; it runs once the user approves.'

/** What the gate reads besides the call: whether the routine in flight allows investigations, and the time an approval's expiry is checked against. */
export interface GateContext { routineAllowsInvestigate: boolean; now: number }

/** Whether a write may run now. Only a person's own request (`user`, `slack`) is ungated; every other origin fails closed. */
export function allows(call: GatedCall, offers: readonly Offer[], rules: readonly LearnedRule[], modes: Record<ActionGroup, GroupMode>, ctx: GateContext): GateResult {
  if (call.origin === 'user' || call.origin === 'slack') return { ok: true, via: 'reactive' }
  const group = groupOf(call.action)
  if (modes[group] === 'off') return { ok: false, why: `${group} is switched off in Settings → Regent → Proactive.` }
  if (call.offerId !== null) {
    const o = offers.find((x) => x.id === call.offerId)
    const chosen = o?.chosen ?? null
    const choice = o !== undefined && chosen !== null ? o.choices[chosen] : undefined
    if (o?.state === 'approved' && ctx.now > o.expiresAt) return { ok: false, why: `Offer ${call.offerId} has expired; its yes no longer holds. ${REFUSED}` }
    if (o !== undefined && o.state === 'approved' && choice !== undefined && sameAction(choice, call.action)) return { ok: true, via: 'offer' }
    return { ok: false, why: `Offer ${call.offerId} is not approved for this action, or was already used. ${REFUSED}` }
  }
  if (group === 'investigate' && ctx.routineAllowsInvestigate) return { ok: true, via: 'rule' }
  if (modes[group] === 'act' || rules.some((r) => ruleCovers(r, call.action))) return { ok: true, via: 'rule' }
  return { ok: false, why: REFUSED }
}
