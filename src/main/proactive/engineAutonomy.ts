import type { Offer, Routine } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { Executor } from './executor'
import { allows } from './gate'
import { scopeKeyOf } from './learning'
import type { ProactiveService } from './proactiveService'

/**
 * Whether an `act` group or rule lets the offer's first choice run without asking, and the executor
 * would take it now (its daily, investigation and retry caps). A rule's failure kind is read off the
 * offer; a rule with a job pattern never allows, because an offer carries no job name.
 */
export function mayActAlone(i: { offer: Offer; settings: ProactiveSettings; routine: Routine | null; executor: Pick<Executor, 'reserve'>; service: Pick<ProactiveService, 'describeChoices'>; now: number }): boolean {
  const action = i.offer.choices[0]
  // A choice whose target cannot be named is refused as an answer, so the owner is asked instead.
  if (action === undefined || i.service.describeChoices(i.offer)[0]?.resolved === false) return false
  const s = i.settings
  const failureKind = scopeKeyOf(i.offer).split('|')[2] ?? ''
  const rules = s.rules.flatMap((r) => {
    const { failureKind: wanted, ...scope } = r.scope
    if (r.scope.jobPattern !== undefined || (wanted !== undefined && wanted !== failureKind)) return []
    return [{ ...r, scope }]
  })
  const verdict = allows({ action, offerId: null, origin: 'cycle' }, [], rules, s.groups, { routineAllowsInvestigate: i.routine?.allowsInvestigate ?? false, now: i.now })
  if (!verdict.ok) return false
  const slot = i.executor.reserve({ ...i.offer, chosen: 0, autonomous: true })
  if (typeof slot === 'string') return false
  slot.release()
  return true
}
