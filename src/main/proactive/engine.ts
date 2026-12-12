import type { ActivityEntry, Importance, Offer, Presence, Reach, Routine, Signal } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { fireAndForget } from '../log/fireAndForget'
import { awayCardEmpty, awayCardText } from './awayCard'
import { checkBackWake, editWake, highestReach, reviewWake, routineWake, signalsWake } from './engineWake'
import { allows } from './gate'
import { backOff, suggest, scopeKeyOf } from './learning'
import { BASE_IMPORTANCE, decide } from './policy'
import { ReachLimiter } from './reach'
import { buildSnapshot, snapshotChanged, type ItemState } from './snapshot'
import type { ActionLog } from './actionLog'
import type { GoalBoardImpl } from './goals'
import type { Executor } from './executor'
import type { PresenceSource } from './ports'
import type { ProactiveService } from './proactiveService'
import type { Transition } from './offers'
import type { Brief } from './slackFormat'

export interface Deliver {
  inApp(offer: Offer, notify: boolean): void
  slack(offer: Offer): Promise<void>
  slackBatch(offers: Offer[]): Promise<void>
  brief(b: Brief, reach: Reach): Promise<void>
  awayCard(text: string): void
}

export interface EngineDeps {
  service: ProactiveService
  executor: Pick<Executor, 'execute'>
  goals: GoalBoardImpl
  actions: ActionLog
  presence: PresenceSource
  seenAt: (sessionId: string) => number | null
  settings: () => ProactiveSettings
  /** Sends one proactive turn to Regent; resolves when it is queued. Gated by `proactiveRegent` at the call site. */
  wake: (text: string) => Promise<void>
  deliver: Deliver
  itemStates: () => ItemState[]
  sessions: () => { id: string; title: string; status: string }[]
  allows: (feature: 'proactiveRegent' | 'proactiveSlack') => boolean
  /** True while the 5-hour usage is at or above Regent's `pauseAboveUsagePercent`; the situation review waits. */
  usagePaused: () => boolean
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (t: unknown) => void
}

interface Pending { signal: Signal; firstSeenAt: number; importance: Importance }
interface Batched { signal: Signal; reach: Reach }

const BATCH_MS = 30_000
const ENGINE_TICK_MS = 60_000
const KEPT_MAX = 50

const isGone = (p: Presence): boolean => p.kind === 'away' || p.kind === 'outsideHours'

/** Turns signals into wakes, offers into deliveries and approvals into runs. */
export class Engine {
  private readonly pending = new Map<string, Pending>()
  private batch: Batched[] = []
  /** Signals a wake could not take (`proactiveRegent` off); the next allowed wake carries them. */
  private kept: Batched[] = []
  private batchTimer: unknown = null
  private tickTimer: unknown = null
  private readonly recheckTimers = new Set<unknown>()
  private held: Offer[] = []
  private readonly reachOf = new Map<string, Reach>()
  private readonly limiter: ReachLimiter
  private routine: Routine | null = null
  private lastReview: string | null = null
  private leftAt: number | null = null
  private seq = 0
  private disposed = false
  private readonly unsubscribe: () => void

  constructor(private readonly d: EngineDeps) {
    this.limiter = new ReachLimiter(d.now)
    this.unsubscribe = d.service.onAnswered((offer, t) => { this.answered(offer, t) })
    this.armTick()
  }

  ingest(signal: Signal): void {
    const importance = BASE_IMPORTANCE[signal.kind]
    const s: Signal = { ...signal, baseImportance: importance }
    if (s.kind === 'routineDue' || s.kind === 'checkBackDue' || s.kind === 'reviewDue') {
      fireAndForget(this.special(s), 'proactive')
      return
    }
    this.consider({ signal: s, firstSeenAt: this.d.now(), importance })
  }

  /** Called by the offer tool after `service.addOffer`. */
  offered(offer: Offer): void {
    const s = this.d.settings()
    if (!s.enabled) return
    if (s.shadow) { this.activity('shadow', `Would have offered: ${offer.summary}`, false, offer.id); return }
    if (this.mayActAlone(offer)) {
      this.d.service.markAutonomous(offer.id)
      this.d.service.answer(offer.id, { kind: 'yes' }, 'apiary')
      return
    }
    fireAndForget(this.deliver(offer), 'proactive')
  }

  /** Called by `send_brief`. */
  async brief(b: Brief): Promise<void> {
    const s = this.d.settings()
    if (!s.enabled) return
    if (s.shadow) { this.activity('shadow', 'Would have sent the brief', false); return }
    if (isGone(this.d.presence()) && this.d.allows('proactiveSlack') && this.limiter.admit('slack', 'important', 'brief') === 'send') {
      await this.d.deliver.brief(b, 'slack')
      return
    }
    await this.d.deliver.brief(b, 'inApp')
  }

  presenceChanged(prev: Presence, next: Presence): void {
    if (!isGone(prev)) {
      if (isGone(next)) this.leftAt = this.d.now()
      return
    }
    if (isGone(next)) return
    const since = prev.kind === 'away' ? prev.sinceMs : (this.leftAt ?? 0)
    const heldIds = new Set(this.held.map((o) => o.id))
    const card = {
      done: this.d.service.state().activity.filter((e) => e.kind === 'autonomous' && e.at >= since).map((e) => e.text),
      waiting: this.d.service.offers.all().filter((o) => o.state === 'offered' && !heldIds.has(o.id) && this.reachOf.get(o.id) !== 'none').map((o) => o.summary),
      held: this.held.filter((o) => this.d.service.offers.get(o.id)?.state === 'offered').map((o) => o.summary),
    }
    this.held = []
    this.leftAt = null
    if (!awayCardEmpty(card)) this.d.deliver.awayCard(awayCardText(card))
  }

  turnEnded(): void { this.routine = null }

  /** The routine whose turn is running, for the gate's `routineAllowsInvestigate`. */
  currentRoutine(): Routine | null { return this.routine }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    for (const t of this.recheckTimers) this.d.clearTimer(t)
    this.recheckTimers.clear()
    if (this.batchTimer !== null) this.d.clearTimer(this.batchTimer)
    if (this.tickTimer !== null) this.d.clearTimer(this.tickTimer)
    this.batchTimer = null
    this.tickTimer = null
  }

  private consider(p: Pending): void {
    const sessionId = p.signal.subject.type === 'session' ? p.signal.subject.id : null
    const d = decide({
      signal: p.signal, importance: p.importance, presence: this.d.presence(), seenAt: sessionId === null ? null : this.d.seenAt(sessionId),
      firstSeenAt: p.firstSeenAt, settings: this.d.settings(), now: this.d.now(),
    })
    if (d.route === 'drop') { this.pending.delete(p.signal.id); return }
    if (d.route === 'wait') {
      this.pending.set(p.signal.id, p)
      const timer = this.d.setTimer(() => {
        this.recheckTimers.delete(timer)
        if (this.pending.get(p.signal.id) === p) this.consider(p)
      }, Math.max(1000, d.recheckAt - this.d.now()))
      this.recheckTimers.add(timer)
      return
    }
    this.pending.delete(p.signal.id)
    this.batch.push({ signal: p.signal, reach: d.reach })
    if (this.batchTimer === null) {
      this.batchTimer = this.d.setTimer(() => { this.batchTimer = null; fireAndForget(this.flush(), 'proactive') }, BATCH_MS)
    }
  }

  private async flush(): Promise<void> {
    const items = [...this.kept, ...this.batch]
    this.kept = []
    this.batch = []
    if (items.length === 0) return
    const reach = highestReach(items.map((i) => i.reach))
    const sent = await this.wakeWith(() => signalsWake(reach, this.snapshot(items.map((i) => i.signal))))
    if (!sent) this.kept = items.slice(-KEPT_MAX)
  }

  private async special(s: Signal): Promise<void> {
    const settings = this.d.settings()
    if (!settings.enabled) return
    if (s.kind === 'routineDue') {
      const routineId = s.subject.type === 'routine' ? s.subject.id : null
      const r = settings.routines.find((x) => x.id === routineId)
      if (r === undefined) return
      this.routine = r
      let sent = false
      try { sent = await this.wakeWith(() => routineWake(r, this.snapshot([]))) } finally { if (!sent) this.routine = null }
      return
    }
    if (s.kind === 'checkBackDue') {
      const id = s.subject.type === 'checkBack' ? s.subject.id : s.id
      const about = String(s.facts.about ?? '')
      await this.wakeWith(() => checkBackWake(id, about, this.snapshot([])))
      return
    }
    if (this.d.usagePaused()) return
    const snap = this.snapshot([])
    if (!snapshotChanged(this.lastReview, snap)) return
    if (await this.wakeWith(() => reviewWake(snap))) this.lastReview = snap
  }

  private async wakeWith(text: () => string): Promise<boolean> {
    if (!this.d.allows('proactiveRegent')) return false
    await this.d.wake(text())
    return true
  }

  private snapshot(signals: Signal[]): string {
    return buildSnapshot({
      goals: this.d.goals.all(), items: this.d.itemStates(), offers: this.d.service.offers.all(), sessions: this.d.sessions(),
      signals, presence: this.d.presence(), now: this.d.now(),
    })
  }

  /** An `act` group or rule allows the offer's first choice; a rule's failure kind is read off the offer. */
  private mayActAlone(offer: Offer): boolean {
    const action = offer.choices[0]
    if (action === undefined) return false
    const s = this.d.settings()
    const failureKind = scopeKeyOf(offer).split('|')[2] ?? ''
    const rules = s.rules.flatMap((r) => {
      const { failureKind: wanted, ...scope } = r.scope
      if (r.scope.jobPattern !== undefined || (wanted !== undefined && wanted !== failureKind)) return []
      return [{ ...r, scope }]
    })
    return allows({ action, offerId: null, origin: 'cycle' }, [], rules, s.groups, { routineAllowsInvestigate: this.routine?.allowsInvestigate ?? false }).ok
  }

  private reachFor(offer: Offer): Reach {
    const signal: Signal = { id: offer.id, kind: 'reviewDue', at: offer.createdAt, subject: offer.subject, baseImportance: offer.importance, facts: {} }
    const d = decide({ signal, importance: offer.importance, presence: this.d.presence(), seenAt: null, firstSeenAt: 0, settings: this.d.settings(), now: this.d.now() })
    return d.route === 'wake' ? d.reach : 'inApp'
  }

  private async deliver(offer: Offer): Promise<void> {
    const reach = this.reachFor(offer)
    this.reachOf.set(offer.id, reach)
    if (reach === 'none') { this.held.push(offer); return }
    if (reach === 'slack' && this.d.allows('proactiveSlack')) {
      if (this.limiter.admit('slack', offer.importance, 'offer') === 'batch') { this.limiter.queue(offer.id); return }
      await this.d.deliver.slack(offer)
      return
    }
    this.d.deliver.inApp(offer, this.d.presence().kind !== 'here' && this.d.settings().desktopNotifications)
  }

  private async deliverBatch(ids: string[]): Promise<void> {
    const offers = ids.flatMap((id) => { const o = this.d.service.offers.get(id); return o?.state === 'offered' ? [o] : [] })
    if (offers.length === 0) return
    if (this.d.allows('proactiveSlack')) {
      await this.d.deliver.slackBatch(offers)
      return
    }
    for (const o of offers) this.d.deliver.inApp(o, this.d.settings().desktopNotifications)
  }

  private answered(offer: Offer, t: Transition): void {
    if (offer.state === 'declined') this.declined(offer)
    if (t.effect === 'execute') fireAndForget(this.run(offer), 'proactive')
    const answer = offer.answers.at(-1)?.answer
    if (t.effect === 'toRegent' && answer?.kind === 'edit') {
      const text = answer.text
      fireAndForget(this.wakeWith(() => editWake(offer.id, text)), 'proactive')
    }
    if (offer.autonomous) return
    this.d.actions.add({ kind: 'answeredOffer', subject: offer.subject })
    const { service } = this.d
    service.setSuggestions(suggest({
      evidence: service.evidence(), offers: service.offers.all(), actions: this.d.actions.recent(30), rules: this.d.settings().rules, now: this.d.now(),
    }))
  }

  private declined(offer: Offer): void {
    const { rules, note } = backOff(this.d.settings().rules, offer)
    if (note === null) return
    this.d.service.saveRules(rules)
    this.activity('report', note, false, offer.id)
  }

  private async run(offer: Offer): Promise<void> {
    const result = await this.d.executor.execute(offer.id)
    if (offer.autonomous) this.activity('autonomous', `${offer.summary}: ${result}`, true, offer.id)
  }

  private minute(): void {
    const now = this.d.now()
    for (const o of this.d.service.offers.all()) {
      if (o.state !== 'offered' || now < o.expiresAt) continue
      this.d.service.apply(o.id, { kind: 'expire' })
      this.held = this.held.filter((h) => h.id !== o.id)
    }
    const ids = this.limiter.drain()
    if (ids.length > 0) fireAndForget(this.deliverBatch(ids), 'proactive')
  }

  private armTick(): void {
    this.tickTimer = this.d.setTimer(() => {
      this.minute()
      if (!this.disposed) this.armTick()
    }, ENGINE_TICK_MS)
  }

  private activity(kind: ActivityEntry['kind'], text: string, undoable: boolean, offerId?: string): void {
    this.seq += 1
    const at = this.d.now()
    this.d.service.addActivity({ id: `eng-${String(at)}-${String(this.seq)}`, at, kind, text, undoable, ...(offerId === undefined ? {} : { offerId }) })
  }
}
