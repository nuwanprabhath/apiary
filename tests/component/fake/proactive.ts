/**
 * Proactive Regent in the fake, modelled on `ProactiveService` (src/main/proactive): an answer marks an
 * open offer approved, declined or edited and refuses any other with a line; an unknown id answers with
 * a line naming it; a goal action and a rule action change what they find and tell every window with
 * `proactiveChanged`; a rule action and a kept suggestion change the saved rules as main does (a rule
 * with no enforced scope is not kept), and any change to the proactive settings, a save included, is
 * heard as `proactiveChanged`; an undo of an entry that is not there says so. `tests/contract/clauses/proactive.ts` pins it.
 */
import type { ApiaryApi } from '@shared/api'
import { hasEnforcedScope, type Goal, type ProactiveState } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { Env } from './state'

type ProactiveApi = Pick<ApiaryApi, 'proactiveState' | 'proactiveAnswer' | 'proactiveGoalAction' | 'proactiveRuleAction' | 'proactiveUndo' | 'proactiveRunRoutine' | 'proactiveSetAgentToken' | 'proactiveHistoryScan' | 'proactiveHistoryKeep' | 'proactiveHistoryCancel'>

export const EMPTY_PROACTIVE: ProactiveState = { enabled: false, shadow: true, offers: [], targets: {}, goals: [], activity: [], messages: [], suggestions: [], agentTokenSet: false }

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

/**
 * The proactive settings changed: main's state follows them (`enabled`, `shadow`) and every window
 * hears `proactiveChanged`, whichever call changed them (a rule action, a kept suggestion, a save).
 */
export function proactiveSettingsChanged(env: Env, before: ProactiveSettings): void {
  const now = env.state.settings.proactive
  if (JSON.stringify(now) === JSON.stringify(before)) return
  env.state.proactive = { ...env.state.proactive, enabled: now.enabled, shadow: now.shadow }
  env.emit('proactiveChanged', env.state.proactive)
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
    proactiveRuleAction: async (ruleId, action) => {
      const p = state.settings.proactive
      if (action.kind === 'delete') state.settings.proactive = { ...p, rules: p.rules.filter((r) => r.id !== ruleId) }
      else if (action.kind === 'mode') state.settings.proactive = { ...p, rules: p.rules.map((r) => (r.id === ruleId ? { ...r, mode: action.mode } : r)) }
      else {
        const sug = state.proactive.suggestions.find((x) => x.id === action.suggestionId)
        state.proactive = { ...state.proactive, suggestions: state.proactive.suggestions.filter((s) => s.id !== action.suggestionId) }
        if (sug !== undefined && action.kind === 'acceptSuggestion' && !p.rules.some((r) => r.id === sug.id)) {
          state.settings.proactive = { ...p, rules: [...p.rules, { ...sug.rule, id: sug.id, createdAt: 1, source: 'suggested' }] }
        }
      }
      changed()
      proactiveSettingsChanged(env, p)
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
      const rules = [...p.rules], routines = [...p.routines]
      for (const h of picked) {
        if (h.kind === 'rule' && h.rule && hasEnforcedScope(h.rule.scope)) rules.push({ ...h.rule, mode: 'ask', id: h.id, createdAt: 1, source: 'suggested' })
        else if (h.kind === 'routine' && h.routine && !routines.some((r) => r.id === h.routine?.id)) routines.push({ ...h.routine, enabled: false })
      }
      if (picked.length > 0) state.settings.proactive = { ...p, rules, routines }
      proactiveSettingsChanged(env, p)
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
