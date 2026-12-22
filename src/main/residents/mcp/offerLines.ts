import { COULD_NOT_ACT_PREFIX, type Offer, type OfferOutcome, type OfferState } from '@shared/domain/proactive'
import { fenceLine, oneLine } from '@shared/text'
import { agentTime, DAY_MS } from '@shared/time'

const LIST_MAX = 30
const REPORT_SHOWN = 200
const STILL_OPEN: readonly OfferState[] = ['offered', 'approved', 'delegated']

const STATE_WORDS: Record<OfferState, string> = {
  offered: 'waiting for the owner', approved: 'approved, about to run', delegated: 'running', reported: 'finished',
  declined: 'declined', edited: 'the owner answered with other instructions', expired: 'expired unanswered',
  withdrawn: 'withdrawn', superseded: 'dropped as no longer needed',
}

const lastChange = (o: Offer): number =>
  Math.max(o.createdAt, o.answers.at(-1)?.at ?? 0, o.reports.at(-1)?.at ?? 0, o.state === 'expired' ? o.expiresAt : 0)

/** Offers still open, of any age, and those created or settled in the last day: newest first, the open ones kept when there are too many. */
export function recentOffers(offers: readonly Offer[], now: number): Offer[] {
  const newest = [...offers].sort((a, b) => b.createdAt - a.createdAt)
  const open = newest.filter((o) => STILL_OPEN.includes(o.state))
  const settled = newest.filter((o) => !STILL_OPEN.includes(o.state) && now - lastChange(o) < DAY_MS)
  return [...open, ...settled].slice(0, LIST_MAX).sort((a, b) => b.createdAt - a.createdAt)
}

/** One offer for `list_offers`. A report can quote a job log or an error, so it is fenced. */
export function offerLine(o: Offer): string {
  const report = o.reports.at(-1)?.text
  const failed = o.state === 'reported' && report?.startsWith(COULD_NOT_ACT_PREFIX) === true
  const parts = [o.id, failed ? 'could not be done' : STATE_WORDS[o.state], o.importance, oneLine(o.summary, 200), `offered ${agentTime(o.createdAt)}`]
  if (o.autonomous) parts.push('a rule approved it')
  const line = `- ${parts.join(' · ')}`
  return report === undefined ? line : `${line}\n  last report: ${fenceLine(report, REPORT_SHOWN)}`
}

const OUTCOME_WORDS: Record<OfferOutcome, string> = {
  waiting: "It is waiting for the owner's answer.",
  held: "It is waiting for the owner's answer, and held until they are reachable.",
  ruled: 'A rule approved this and Apiary is running it now: do not ask the owner; list_offers shows what came of it.',
  shadow: 'Shadow mode is on: it was recorded only, and the owner was not asked.',
  off: 'Proactive mode is off: it was recorded only, and the owner was not asked.',
}

/** What `offer` answers: what Apiary did with it. */
export const offeredText = (id: string, outcome: OfferOutcome): string => `Offered ${id}. ${OUTCOME_WORDS[outcome]}`
