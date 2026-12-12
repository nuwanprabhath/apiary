import type { GoalAction, OfferAnswer, RuleAction } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { readSavedSettings, saveInstantSetting } from './settingsStore'
import { surface } from './policy'

/**
 * Saves part of the proactive settings at once (a refusal is a toast). It starts from what is saved
 * now, so two quick changes to different fields both stay.
 */
export function saveProactive(patch: Partial<ProactiveSettings>): void {
  surface(
    readSavedSettings().then((saved) => saveInstantSetting({ proactive: { ...saved.proactive, ...patch } })),
    'Could not save the proactive settings',
  )
}

export function runRoutineNow(routineId: string): void {
  surface(window.apiary.proactiveRunRoutine(routineId), 'Could not start the routine')
}

/** `null` forgets the token. It is never read back: the state only says whether one is set. */
export function setAgentToken(token: string | null): void {
  surface(window.apiary.proactiveSetAgentToken(token), 'Could not save the token')
}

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
