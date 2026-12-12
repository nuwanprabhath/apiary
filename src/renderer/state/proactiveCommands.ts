import type { GoalAction, HistorySuggestion, OfferAnswer, RuleAction } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { readSavedSettings, saveInstantSetting } from './settingsStore'
import { attempt, background, surface } from './policy'

type ProactiveUpdate = Partial<ProactiveSettings> | ((saved: ProactiveSettings) => Partial<ProactiveSettings>)

/** The save in progress: the next one starts when it ends, so each reads what the one before wrote. */
let saving: Promise<unknown> = Promise.resolve()

/**
 * Saves part of the proactive settings at once (a failure is a toast). Saves run one after another,
 * each reading the saved settings when its turn comes, so two quick changes to different fields both
 * stay. Pass a function to build the change from the saved value (a list edited in place), never from
 * what a component rendered.
 */
export function saveProactive(update: ProactiveUpdate): void {
  const turn = saving.then(async () => {
    const saved = (await readSavedSettings()).proactive
    const patch = typeof update === 'function' ? update(saved) : update
    await saveInstantSetting({ proactive: { ...saved, ...patch } })
  })
  saving = attempt(turn, 'Could not save the proactive settings')
}

export function runRoutineNow(routineId: string): void {
  surface(window.apiary.proactiveRunRoutine(routineId), 'Could not start the routine')
}

/** `null` forgets the token. It is never read back: the state only says whether one is set. Resolves to whether it was saved. */
export function setAgentToken(token: string | null): Promise<boolean> {
  return attempt(window.apiary.proactiveSetAgentToken(token), 'Could not save the token')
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

/** Rejects with main's sentence (consent missing, no answer), which the dialog shows. */
export function runHistoryScan(): Promise<HistorySuggestion[]> {
  return window.apiary.proactiveHistoryScan()
}

/** Ends the scan in flight and makes main forget what it found. */
export function cancelHistoryScan(): void {
  background(window.apiary.proactiveHistoryCancel(), 'proactive')
}

export function keepHistory(ids: string[]): Promise<boolean> {
  return attempt(window.apiary.proactiveHistoryKeep(ids), 'Could not save the suggestions')
}

/** Returned policy: the sentence main says about what the undo did, or why it could not. */
export function undoActivity(entryId: string): Promise<string> {
  return window.apiary.proactiveUndo(entryId)
}
