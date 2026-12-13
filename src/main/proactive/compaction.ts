import { FINAL_OFFER_STATES, type ActionEvent, type ActivityEntry, type Goal, type Offer, type OfferEvidence } from '@shared/domain/proactive'
import { LEARN_DAY_MS, learnedOutcome, scopeKeyOf } from './learning'

/** The parts of the store's data this bounds; the store's own types satisfy them. */
interface Bounded { offers: Offer[]; evidence: OfferEvidence[]; goals: Goal[]; activity: ActivityEntry[] }
interface BoundedActions { events: ActionEvent[] }

const ACTION_MAX = 2000
const ACTION_DAYS = 30
const OFFER_FULL_DAYS = 14
const EVIDENCE_DAYS = 30
const GOAL_DAYS = 30
const ACTIVITY_KEPT = 500

/** Bounds both files in place; the store calls it before each save. */
export function compact(d: Bounded, a: BoundedActions, now: number, retentionDays: number): void {
  const cutoff = (days: number): number => now - Math.min(days, retentionDays) * LEARN_DAY_MS
  a.events = a.events.filter((e) => e.at >= cutoff(ACTION_DAYS)).slice(-ACTION_MAX)
  const keep: Offer[] = []
  const shrunk: OfferEvidence[] = []
  for (const o of d.offers) {
    if (FINAL_OFFER_STATES.includes(o.state) && o.createdAt < cutoff(OFFER_FULL_DAYS)) {
      shrunk.push({ id: o.id, at: o.createdAt, group: o.group, scopeKey: scopeKeyOf(o), outcome: learnedOutcome(o) })
    } else keep.push(o)
  }
  d.offers = keep
  d.evidence = [...d.evidence, ...shrunk].filter((e) => e.at >= cutoff(EVIDENCE_DAYS))
  d.goals = d.goals.filter((g) => g.closedAt === undefined || g.closedAt >= cutoff(GOAL_DAYS))
  d.activity = d.activity.filter((x) => x.at >= cutoff(EVIDENCE_DAYS)).slice(-ACTIVITY_KEPT)
}
