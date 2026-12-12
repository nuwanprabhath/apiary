import type { ProactiveService } from '../../proactive/proactiveService'
import type { Handlers } from '../registrar'

type HandledKeys = 'proactiveState' | 'proactiveAnswer' | 'proactiveGoalAction' | 'proactiveRuleAction' | 'proactiveUndo' | 'proactiveSetAgentToken'

/** The guards checked the shapes; the service applies them, saves, and tells every window. */
export function proactiveHandlers(proactive: ProactiveService): Pick<Handlers, HandledKeys> {
  return {
    proactiveState: () => proactive.state(),
    proactiveAnswer: (_e, offerId, answer) => proactive.answer(offerId, answer, 'apiary'),
    proactiveGoalAction: (_e, goalId, action) => { proactive.goalAction(goalId, action) },
    proactiveRuleAction: (_e, ruleId, action) => { proactive.ruleAction(ruleId, action) },
    proactiveUndo: (_e, entryId) => proactive.undo(entryId),
    proactiveSetAgentToken: (_e, token) => proactive.setAgentToken(token),
  }
}
