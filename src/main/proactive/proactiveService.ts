import type { ActivityEntry, GoalAction, Offer, OfferAnswer, ProactiveState, RuleAction, RuleSuggestion } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { OfferBook, type Applied, type OfferEvent, type Transition } from './offers'
import type { ProactiveStore } from './proactiveStore'

export interface ProactiveServiceDeps {
  store: ProactiveStore
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  now: () => number
  /** Broadcasts `proactiveChanged`. */
  emit: (state: ProactiveState) => void
  /** Seals a token for the file (`CodeCipher`); null where nothing can keep a secret safely. */
  sealToken: ((plain: string) => string) | null
}

export type RunRoutineListener = (routineId: string) => void
export type AnsweredListener = (offer: Offer, t: Transition) => void

export class ProactiveService {
  readonly offers: OfferBook
  private suggestions: RuleSuggestion[] = []
  private readonly answered = new Set<AnsweredListener>()
  private readonly runRoutineListeners = new Set<RunRoutineListener>()
  private undoHandler: ((entry: ActivityEntry) => Promise<string>) | null = null

  constructor(private readonly deps: ProactiveServiceDeps) {
    this.offers = new OfferBook(deps.store.read().offers)
  }

  state(): ProactiveState {
    const s = this.deps.settings(), d = this.deps.store.read()
    return {
      enabled: s.enabled, shadow: s.shadow, offers: this.offers.all(), goals: d.goals,
      activity: d.activity.slice(-200), suggestions: this.suggestions, agentTokenSet: d.agentToken !== null,
    }
  }

  addOffer(offer: Offer): void { this.offers.add(offer); this.persist() }

  /** Applies any offer event; listeners hear answers that changed something. */
  apply(id: string, event: OfferEvent): Applied {
    const before = this.offers.get(id)
    const t = this.offers.apply(id, event, this.deps.now())
    if (!t.found || t.offer === before) return t
    this.persist()
    if (event.kind === 'answer' && t.effect !== 'none') for (const l of this.answered) l(t.offer, t)
    return t
  }

  /** A line for the person when the answer changed nothing, else null. */
  answer(id: string, answer: OfferAnswer, via: 'slack' | 'apiary'): string | null {
    return this.apply(id, { kind: 'answer', via, answer }).reply ?? null
  }

  onAnswered(l: AnsweredListener): () => void { this.answered.add(l); return () => { this.answered.delete(l) } }

  /** Asks the engine to run a routine now; an id that is no routine does nothing. */
  runRoutine(id: string): void {
    if (!this.deps.settings().routines.some((r) => r.id === id)) return
    for (const l of this.runRoutineListeners) l(id)
  }

  onRunRoutine(l: RunRoutineListener): () => void { this.runRoutineListeners.add(l); return () => { this.runRoutineListeners.delete(l) } }

  setAgentToken(token: string | null): void {
    const seal = this.deps.sealToken
    if (token !== null && seal === null) throw new Error('This computer cannot keep the token safely.')
    const sealed = token === null || seal === null ? null : seal(token)
    this.deps.store.update((d) => ({ ...d, agentToken: sealed }))
    this.changed()
  }

  goalAction(id: string, action: GoalAction): void {
    const now = this.deps.now()
    this.deps.store.update((d) => ({
      ...d,
      goals: d.goals.map((g) => {
        if (g.id !== id) return g
        if (action.kind === 'confirm') return { ...g, status: 'confirmed' }
        if (action.kind === 'dismiss') return { ...g, status: 'dismissed', closedAt: now }
        if (action.kind === 'done') return { ...g, status: 'done', closedAt: now }
        const { deadline: _old, ...rest } = g
        return { ...rest, title: action.title, ...(action.deadline === null ? {} : { deadline: action.deadline }) }
      }),
    }))
    this.changed()
  }

  setSuggestions(list: RuleSuggestion[]): void { this.suggestions = list; this.changed() }

  ruleAction(id: string, action: RuleAction): void {
    const s = this.deps.settings()
    if (action.kind === 'delete') this.deps.saveSettings({ ...s, rules: s.rules.filter((r) => r.id !== id) })
    else if (action.kind === 'mode') this.deps.saveSettings({ ...s, rules: s.rules.map((r) => (r.id === id ? { ...r, mode: action.mode } : r)) })
    else {
      const sug = this.suggestions.find((x) => x.id === action.suggestionId)
      this.suggestions = this.suggestions.filter((x) => x.id !== action.suggestionId)
      if (sug !== undefined && action.kind === 'acceptSuggestion' && !s.rules.some((r) => r.id === sug.id)) {
        this.deps.saveSettings({ ...s, rules: [...s.rules, { ...sug.rule, id: sug.id, createdAt: this.deps.now(), source: 'suggested' }] })
      }
    }
    this.changed()
  }

  /** Reverses what can be reversed and turns the rule that allowed it to `ask`. */
  onUndo(h: (entry: ActivityEntry) => Promise<string>): void { this.undoHandler = h }

  async undo(entryId: string): Promise<string> {
    const entry = this.deps.store.read().activity.find((e) => e.id === entryId)
    if (entry === undefined || !entry.undoable) return 'There is nothing to undo there.'
    if (this.undoHandler === null) return 'Undo is not available while proactive mode is off.'
    const text = await this.undoHandler(entry)
    this.deps.store.update((d) => ({ ...d, activity: d.activity.map((e) => (e.id === entryId ? { ...e, undoable: false } : e)) }))
    this.changed()
    return text
  }

  changed(): void { this.deps.emit(this.state()) }

  private persist(): void {
    const offers = this.offers.all()
    this.deps.store.update((d) => ({ ...d, offers }))
    this.changed()
  }
}
