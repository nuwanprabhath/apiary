import { hasEnforcedScope, type ActivityEntry, type ChoiceTarget, type OfferAction, type GoalAction, type HistorySuggestion, type LearnedRule, type Offer, type OfferAnswer, type OfferEvidence, type ProactiveState, type RuleAction, type RuleSuggestion } from '@shared/domain/proactive'
import type { RegentMessage } from '@shared/domain/regentMessages'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import type { AgentToken } from './agentToken'
import { unresolvedReply } from './choiceTargets'
import { OfferBook, type Applied, type OfferEvent, type Transition } from './offers'
import type { ProactiveStore } from './proactiveStore'

export interface ProactiveServiceDeps {
  store: ProactiveStore
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  now: () => number
  agentToken: Pick<AgentToken, 'set' | 'clear' | 'isSet'>
  /** The history scan (`historyScan.ts` with its inputs); absent where there is no knowledge index. */
  history?: (cancelled: () => boolean) => Promise<HistorySuggestion[]>
  /** Ends the model call a scan is waiting on. */
  cancelHistory?: () => void
  /** Broadcasts `proactiveChanged`. */
  emit: (state: ProactiveState) => void
}

export type RunRoutineListener = (routineId: string) => void
export type AnsweredListener = (offer: Offer, t: Transition) => void
/** An offer that has a Slack post gained a report, or a reason it was superseded: its text. */
export type ReportedListener = (offer: Offer, text: string) => void

export class ProactiveService {
  readonly offers: OfferBook
  private suggestions: RuleSuggestion[] = []
  private historySuggestions: HistorySuggestion[] = []
  /** Bumped by each scan and each cancel; a scan whose turn has passed is discarded. */
  private historyTurn = 0
  private readonly answered = new Set<AnsweredListener>()
  private readonly reported = new Set<ReportedListener>()
  private readonly runRoutineListeners = new Set<RunRoutineListener>()
  private describer: ((a: OfferAction) => ChoiceTarget) | null = null
  private sentMessages: () => RegentMessage[] = () => []
  private undoHandler: ((entry: ActivityEntry) => Promise<string>) | null = null

  constructor(private readonly deps: ProactiveServiceDeps) {
    this.offers = new OfferBook(deps.store.read().offers)
    this.settleLeftApproved()
  }

  /**
   * A yes the last run did not act on (a quit or crash between approval and run) is settled, never
   * run later: whatever it was for may have moved on, and the person was not told it would wait.
   */
  private settleLeftApproved(): void {
    const left = this.offers.all().filter((o) => o.state === 'approved')
    if (left.length === 0) return
    const now = this.deps.now()
    for (const o of left) this.offers.apply(o.id, { kind: 'report', text: 'Not run: Apiary restarted.' }, now)
    const offers = this.offers.all()
    this.deps.store.update((d) => ({ ...d, offers }))
  }

  state(): ProactiveState {
    const s = this.deps.settings(), d = this.deps.store.read()
    return {
      enabled: s.enabled, shadow: s.shadow, offers: this.offers.all(), targets: this.targets(), goals: d.goals,
      activity: d.activity.slice(-200), messages: this.sentMessages(), suggestions: this.suggestions, agentTokenSet: this.deps.agentToken.isSet(),
    }
  }

  /** How a choice's target is named from main's own data; set once the session store and residents exist. */
  setDescriber(describe: (a: OfferAction) => ChoiceTarget): void { this.describer = describe }

  /** Where the messages Regent sent to sessions are read; the container sets it. Its owner calls `changed` on each change. */
  setSentMessages(read: () => RegentMessage[]): void { this.sentMessages = read }

  /** What each choice of an offer acts on. The runtime always sets a describer; a bare service (a unit test's) names nothing. */
  describeChoices(offer: Pick<Offer, 'choices'>): ChoiceTarget[] {
    const describe = this.describer
    return offer.choices.map((c) => (describe === null ? { resolved: true, name: '', detail: '' } : describe(c)))
  }

  private targets(): Record<string, ChoiceTarget[]> {
    return Object.fromEntries(this.offers.all().map((o) => [o.id, this.describeChoices(o)]))
  }

  addOffer(offer: Offer): void { this.offers.add(offer); this.persist() }

  /** Applies any offer event; listeners hear answers that changed something. */
  apply(id: string, event: OfferEvent): Applied {
    const before = this.offers.get(id)
    const t = this.offers.apply(id, event, this.deps.now())
    if (!t.found || t.offer === before) return t
    this.persist()
    if (event.kind === 'answer') for (const l of this.answered) l(t.offer, t)
    if ((event.kind === 'report' || event.kind === 'supersede') && t.offer.slack !== undefined) {
      const text = event.kind === 'report' ? event.text : event.why
      for (const l of this.reported) l(t.offer, text)
    }
    return t
  }

  /** Marks an offer as approved without asking, by a rule or a group set to `act`. */
  markAutonomous(id: string): void { if (this.offers.markAutonomous(id)) this.persist() }

  addActivity(entry: ActivityEntry): void {
    this.deps.store.update((d) => ({ ...d, activity: [...d.activity, entry] }))
    this.changed()
  }

  evidence(): OfferEvidence[] { return this.deps.store.read().evidence }

  /** Replaces the learned rules (a decline turning one back to `ask`). */
  saveRules(rules: LearnedRule[]): void { this.deps.saveSettings({ ...this.deps.settings(), rules }); this.changed() }

  /** A line for the person when the answer changed nothing, else null. */
  answer(id: string, answer: OfferAnswer, via: 'slack' | 'apiary'): string | null {
    const offer = this.offers.get(id)
    if (offer !== null && offer.state === 'offered' && (answer.kind === 'yes' || answer.kind === 'choice')) {
      const target = this.describeChoices(offer)[answer.kind === 'yes' ? 0 : answer.index]
      if (target !== undefined && !target.resolved) return unresolvedReply(target)
    }
    return this.apply(id, { kind: 'answer', via, answer }).reply ?? null
  }

  onReported(l: ReportedListener): () => void { this.reported.add(l); return () => { this.reported.delete(l) } }

  onAnswered(l: AnsweredListener): () => void { this.answered.add(l); return () => { this.answered.delete(l) } }

  /** Asks the engine to run a routine now; an id that is no routine does nothing. */
  runRoutine(id: string): void {
    if (!this.deps.settings().routines.some((r) => r.id === id)) return
    for (const l of this.runRoutineListeners) l(id)
  }

  onRunRoutine(l: RunRoutineListener): () => void { this.runRoutineListeners.add(l); return () => { this.runRoutineListeners.delete(l) } }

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

  /** Runs the history scan and holds its suggestions in memory only; a new scan replaces them. */
  async scanHistory(): Promise<HistorySuggestion[]> {
    if (this.deps.history === undefined) throw new Error('Learning from your history is not available.')
    const turn = ++this.historyTurn
    const found = await this.deps.history(() => turn !== this.historyTurn)
    if (turn !== this.historyTurn) throw new Error('Cancelled.')
    this.historySuggestions = found
    return found
  }

  /** Stops the scan in flight and forgets the last scan's suggestions, so a later keep saves nothing. */
  cancelHistory(): void {
    this.historyTurn += 1
    this.historySuggestions = []
    this.deps.cancelHistory?.()
  }

  /** Saves the ticked suggestions of the last scan: rules as suggested and asking first, routines switched off. */
  keepHistory(ids: string[]): void {
    const picked = this.historySuggestions.filter((h) => ids.includes(h.id))
    this.historySuggestions = []
    const s = this.deps.settings()
    const rules = [...s.rules], routines = [...s.routines]
    for (const h of picked) {
      if (h.kind === 'rule' && h.rule && hasEnforcedScope(h.rule.scope)) rules.push({ ...h.rule, mode: 'ask', id: h.id, createdAt: this.deps.now(), source: 'suggested' })
      else if (h.kind === 'routine' && h.routine && !routines.some((r) => r.id === h.routine?.id)) routines.push({ ...h.routine, enabled: false })
    }
    if (picked.length > 0) this.deps.saveSettings({ ...s, rules, routines })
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

  /** Stores the agents' read-only GitLab token sealed, or removes it (null). Windows hear only whether one is set. */
  async setAgentToken(token: string | null): Promise<void> {
    if (token === null) this.deps.agentToken.clear()
    else await this.deps.agentToken.set(token)
    this.changed()
  }

  /** Withdraws every offer still live: a consent the offers rested on is gone. Returns how many. */
  withdrawLive(): number {
    let n = 0
    for (const o of this.offers.all()) {
      const t = this.apply(o.id, { kind: 'withdraw' })
      if (t.found && t.offer !== o) n += 1
    }
    return n
  }

  /** Forgets everything personal: offers, goals, events, the token, and the rules, routines and status commands back to their defaults. */
  forgetAll(): void {
    this.offers.clear()
    this.deps.store.clearAll()
    this.deps.agentToken.clear()
    this.suggestions = []
    this.historySuggestions = []
    this.deps.saveSettings({ ...this.deps.settings(), rules: [], routines: structuredClone(PROACTIVE_DEFAULTS.routines), statusCommands: [] })
    this.changed()
  }

  /** What an export holds: both files without the token, and the rules, routines and status commands. */
  exportable(): { main: object; actions: object; settings: object } {
    const { agentToken: _token, ...main } = { ...this.deps.store.read(), offers: this.offers.all() }
    const { rules, routines, statusCommands } = this.deps.settings()
    return { main, actions: this.deps.store.readActions(), settings: { rules, routines, statusCommands } }
  }

  /** Applies the retention now, through the store's own compaction; returns how many entries went. */
  compactNow(): number { return this.deps.store.compactNow() }

  private persist(): void {
    const offers = this.offers.all()
    this.deps.store.update((d) => ({ ...d, offers }))
    this.changed()
  }
}
