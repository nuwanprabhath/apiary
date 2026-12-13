/**
 * Proactive Regent in the fake, modelled on `ProactiveService` (src/main/proactive): an answer marks an
 * open offer approved, declined or edited and refuses any other with a line; an unknown id answers with
 * a line naming it; a goal action and a rule action change what they find and tell every window with
 * `proactiveChanged`; an undo of an entry that is not there says so. `tests/contract/clauses/proactive.ts` pins it.
 */
import type { ApiaryApi } from '@shared/api'
import type { Goal, ProactiveState } from '@shared/domain/proactive'
import type { Env } from './state'

type ProactiveApi = Pick<ApiaryApi, 'proactiveState' | 'proactiveAnswer' | 'proactiveGoalAction' | 'proactiveRuleAction' | 'proactiveUndo' | 'proactiveRunRoutine' | 'proactiveSetAgentToken' | 'proactiveHistoryScan' | 'proactiveHistoryKeep' | 'proactiveHistoryCancel'>

export const EMPTY_PROACTIVE: ProactiveState = { enabled: false, shadow: true, offers: [], targets: {}, goals: [], activity: [], suggestions: [], agentTokenSet: false }

/** Fills a target for each offer a test seeded without one, as main would resolve it; `targets` given by the test win. */
export function withTargets(p: ProactiveState): ProactiveState {
  const targets = { ...p.targets }
  for (const o of p.offers) {
    targets[o.id] ??= o.choices.map((c) => ({
      resolved: true,
      name: c.kind === 'sendToSession' ? 'Fix login' : c.kind === 'startSession' ? 'apiary' : c.kind === 'askResident' ? 'Regent' : c.project,
      detail: c.kind === 'sendToSession' ? c.sessionId.slice(0, 8) : c.kind === 'ciJob' ? `job ${String(c.jobId)}` : '',
    }))
  }
  return { ...p, targets }
}

export function proactiveApi(env: Env): ProactiveApi {
  const { state, emit } = env
  let abortScan: (() => void) | null = null
  const changed = (): void => { emit('proactiveChanged', state.proactive) }
  return {
    proactiveState: async () => state.proactive,
    proactiveAnswer: async (offerId, answer) => {
      const offer = state.proactive.offers.find((o) => o.id === offerId)
      if (offer === undefined) return `There is no offer ${offerId}.`
      if (offer.state !== 'offered') return `This offer is already ${offer.state}.`
      const next = answer.kind === 'no' ? 'declined' : answer.kind === 'edit' ? 'edited' : 'approved'
      if (next === 'approved' && (answer.kind === 'choice' ? answer.index : 0) >= offer.choices.length) return `Reply 1, no, or what to do instead.`
      const picked = state.proactive.targets[offerId]?.[answer.kind === 'choice' ? answer.index : 0]
      if (next === 'approved' && picked?.resolved === false) return `${picked.name}: Apiary cannot find the target of that choice, so it cannot be approved. Open Apiary to read the offer.`
      const chosen = next === 'approved' ? (answer.kind === 'choice' ? answer.index : 0) : null
      state.proactive = { ...state.proactive, offers: state.proactive.offers.map((o) => (o.id === offerId ? { ...o, state: next, chosen } : o)) }
      changed()
      return null
    },
    proactiveGoalAction: async (goalId, action) => {
      const edit = (g: Goal): Goal => {
        if (action.kind === 'confirm') return { ...g, status: 'confirmed' }
        if (action.kind === 'dismiss') return { ...g, status: 'dismissed' }
        if (action.kind === 'done') return { ...g, status: 'done' }
        return { ...g, title: action.title }
      }
      state.proactive = { ...state.proactive, goals: state.proactive.goals.map((g) => (g.id === goalId ? edit(g) : g)) }
      changed()
    },
    proactiveRuleAction: async (_ruleId, action) => {
      if (action.kind === 'acceptSuggestion' || action.kind === 'rejectSuggestion') {
        state.proactive = { ...state.proactive, suggestions: state.proactive.suggestions.filter((s) => s.id !== action.suggestionId) }
      }
      changed()
    },
    proactiveRunRoutine: async () => undefined,
    proactiveHistoryScan: () => {
      if (state.historyScanRefusal !== null) return Promise.reject(new Error(state.historyScanRefusal))
      if (!state.historyScanHeld) return Promise.resolve(state.historyScan)
      return new Promise((_resolve, reject) => { abortScan = () => { reject(new Error('Cancelled.')) } })
    },
    proactiveHistoryCancel: async () => {
      state.historyScan = []
      abortScan?.()
      abortScan = null
    },
    proactiveHistoryKeep: async (ids) => {
      const picked = state.historyScan.filter((h) => ids.includes(h.id))
      state.historyScan = []
      const p = state.settings.proactive
      state.settings.proactive = {
        ...p,
        rules: [...p.rules, ...picked.flatMap((h) => (h.rule ? [{ ...h.rule, mode: 'ask' as const, id: h.id, createdAt: 1, source: 'suggested' as const }] : []))],
        routines: [...p.routines, ...picked.flatMap((h) => (h.routine ? [{ ...h.routine, enabled: false }] : []))],
      }
    },
    proactiveSetAgentToken: async (token) => {
      state.proactive = { ...state.proactive, agentTokenSet: token !== null }
      changed()
    },
    proactiveUndo: async (entryId) => {
      const entry = state.proactive.activity.find((e) => e.id === entryId)
      if (entry === undefined || !entry.undoable) return 'There is nothing to undo there.'
      return 'Undo is not available while proactive mode is off.'
    },
  }
}
