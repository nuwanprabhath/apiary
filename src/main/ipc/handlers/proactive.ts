import type { ProactiveService } from '../../proactive/proactiveService'
import type { Handlers } from '../registrar'

type HandledKeys = 'proactiveState' | 'proactiveAnswer' | 'proactiveGoalAction' | 'proactiveRuleAction' | 'proactiveUndo' | 'proactiveRunRoutine' | 'proactiveSetAgentToken' | 'proactiveHistoryScan' | 'proactiveHistoryKeep' | 'proactiveHistoryCancel'

/** The guards checked the shapes; the service applies them, saves, and tells every window. */
export function proactiveHandlers(proactive: ProactiveService): Pick<Handlers, HandledKeys> {
  return {
    proactiveState: () => proactive.state(),
    proactiveAnswer: (_e, offerId, answer) => proactive.answer(offerId, answer, 'apiary'),
    proactiveGoalAction: (_e, goalId, action) => { proactive.goalAction(goalId, action) },
    proactiveRuleAction: (_e, ruleId, action) => { proactive.ruleAction(ruleId, action) },
    proactiveUndo: (_e, entryId) => proactive.undo(entryId),
    proactiveRunRoutine: (_e, routineId) => { proactive.runRoutine(routineId) },
    proactiveSetAgentToken: (_e, token) => proactive.setAgentToken(token),
    proactiveHistoryScan: () => proactive.scanHistory(),
    proactiveHistoryCancel: () => { proactive.cancelHistory() },
    proactiveHistoryKeep: (_e, ids) => { proactive.keepHistory(ids) },
  }
}
