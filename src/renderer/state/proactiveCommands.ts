import type { GoalAction, OfferAnswer, RuleAction } from '@shared/domain/proactive'
import { surface } from './policy'

/** Returned policy: the card shows main's refusal ("already declined") inline; null means it took. */
export function answerOffer(offerId: string, answer: OfferAnswer): Promise<string | null> {
  return window.apiary.proactiveAnswer(offerId, answer)
}

export function goalAction(goalId: string, action: GoalAction): void {
  surface(window.apiary.proactiveGoalAction(goalId, action), 'Could not update the goal')
}

export function ruleAction(ruleId: string, action: RuleAction): void {
  surface(window.apiary.proactiveRuleAction(ruleId, action), 'Could not update the rule')
}

/** Returned policy: the sentence main says about what the undo did, or why it could not. */
export function undoActivity(entryId: string): Promise<string> {
  return window.apiary.proactiveUndo(entryId)
}
