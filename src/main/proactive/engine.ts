import type { ActivityEntry, Importance, Offer, OfferOutcome, Presence, Reach, Routine, Signal, SubjectRef } from '@shared/domain/proactive'
import { errorMessage } from '@shared/errors'
import { groupedCheckBackLabel, signalsLabel } from '@shared/noteLabels'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { awayCardEmpty, awayCardText } from './awayCard'
import { mayActAlone } from './engineAutonomy'
import type { Deliver, EngineDeps } from './engineTypes'
import { checkBacksWake, editWake, highestReach, reviewWake, routineWake, signalsWake, type WakeLogged } from './engineWake'
import { backOff, suggest } from './learning'
import { BASE_IMPORTANCE, decide } from './policy'
import { ReachLimiter } from './reach'
import { buildSnapshot, snapshotChanged } from './snapshot'
import type { Transition } from './offers'
import type { Brief } from './slackFormat'

export type { Deliver, EngineDeps }

/** On the first wake after a start, offers settled in this time before it. */
const SETTLED_FIRST_MS = 6 * 60 * 60_000

interface Pending { signal: Signal; firstSeenAt: number; importance: Importance }
interface Batched { signal: Signal; reach: Reach }

const BATCH_MS = 30_000
/** Reports on one offer posted to its Slack thread; later ones are recorded on the offer only. */
const REPORT_POSTS_MAX = 3
const ENGINE_TICK_MS = 60_000
const KEPT_MAX = 50
const BRIEF_SUBJECT: SubjectRef = { type: 'routine', id: 'brief' }

const isGone = (p: Presence): boolean => p.kind === 'away' || p.kind === 'outsideHours'

/** Turns signals into wakes, offers into deliveries and approvals into runs. */
export class Engine {
  private readonly pending = new Map<string, Pending>()
  private batch: Batched[] = []
  /** Signals a wake could not take (privacy gate, a pause or a failed send); the next wake carries them. */
  private kept: Batched[] = []
  private batchTimer: unknown = null
  private tickTimer: unknown = null
  private pauseTimer: unknown = null
  private pausedUntil: number | null = null
  private readonly recheckTimers = new Set<unknown>()
  private held: Offer[] = []
  private readonly reachOf = new Map<string, Reach>()
  private readonly limiter: ReachLimiter
  private routine: Routine | null = null
  /** Wakes sent whose turn has not ended. The routine marker is trusted only when the routine's is the one turn. */
  private inFlight = 0
  /** Routines and check-backs that fell due, and edit answers given, during a pause; sent once when it ends. */
  private dueDuringPause: Signal[] = []
  private editsDuringPause: { offerId: string; text: string }[] = []
  private lastReview: string | null = null
  /** Offers settled after this reach Regent in its next wake's snapshot; moved on only when a wake goes out. */
  private settledSince: number | null = null
  private snapshotAt: number | null = null
  /** Check-backs that fell due in the same moment: one wake and one chip for all of them. */
  private dueCheckBacks: { id: string; about: string }[] = []
  /** A review fell due while `dueCheckBacks` waited: it goes in their wake. */
  private reviewWithCheckBacks = false
  private leftAt: number | null = null
  private seq = 0
  private disposed = false
  private readonly unsubscribe: () => void

  constructor(private readonly d: EngineDeps) {
    this.limiter = new ReachLimiter(d.now)
    const stopAnswers = d.service.onAnswered((offer, t) => { this.answered(offer, t) })
    const stopReports = d.service.onReported((offer, text) => { this.reported(offer, text) })
    this.unsubscribe = () => { stopAnswers(); stopReports() }
    this.armTick()
  }

  ingest(signal: Signal): void {
    if (this.disposed) return
    const importance = BASE_IMPORTANCE[signal.kind]
    const s: Signal = { ...signal, baseImportance: importance }
    if (s.kind === 'routineDue' || s.kind === 'checkBackDue' || s.kind === 'reviewDue') {
      fireAndForget(this.special(s), 'proactive')
      return
    }
    this.consider({ signal: s, firstSeenAt: this.d.now(), importance })
  }

  /** Called by the offer tool after `service.addOffer`. */
  offered(offer: Offer): OfferOutcome {
    if (this.disposed) return 'off'
    const s = this.d.settings()
    if (!s.enabled) return 'off'
    if (s.shadow) { this.activity('shadow', `Would have offered: ${offer.summary}`, false, offer.id); return 'shadow' }
    if (!this.paused() && mayActAlone({ offer, settings: s, routine: this.currentRoutine(), executor: this.d.executor, service: this.d.service, now: this.d.now() })) {
      this.d.service.markAutonomous(offer.id)
      this.d.service.answer(offer.id, { kind: 'yes' }, 'apiary')
      return 'ruled'
    }
    const reach = this.ladder(offer.subject, offer.importance)
    fireAndForget(this.deliver(offer, reach), 'proactive')
    return reach === 'none' && !this.paused() ? 'held' : 'waiting'
  }

  /** The thread of an offer already posted to Slack hears what came of it; consent and the mode gate it like every proactive post. */
  private reported(offer: Offer, text: string): void {
    const s = this.d.settings()
    if (this.disposed || !s.enabled || s.shadow || !this.d.allows('proactiveSlack')) return
    // The offer keeps every report, so the count survives a restart; those past the cap stay in Apiary.
    if (offer.reports.length > REPORT_POSTS_MAX) {
      if (offer.reports.length === REPORT_POSTS_MAX + 1) this.activity('report', "Regent's further reports on this offer are in Apiary only.", false, offer.id)
      return
    }
    fireAndForget(this.d.deliver.report(offer, text).catch((e: unknown) => { log.warn('proactive', 'follow-up to Slack failed', { error: errorMessage(e) }) }), 'proactive')
  }

  /** Called by `send_brief`: it follows the reach ladder but not the Slack rate limit. */
  async brief(b: Brief): Promise<void> {
    if (this.disposed) return
    const s = this.d.settings()
    if (!s.enabled) return
    if (s.shadow) { this.activity('shadow', 'Would have sent the brief', false); return }
    if (!this.paused() && this.ladder(BRIEF_SUBJECT, 'important') === 'slack' && this.d.allows('proactiveSlack')) {
      this.limiter.admit('slack', 'important', 'brief')
      try {
        await this.d.deliver.brief(b, 'slack')
        return
      } catch (e) {
        this.limiter.refund()
        log.warn('proactive', 'brief to Slack failed; showing it in the app', { error: errorMessage(e) })
      }
    }
    await this.d.deliver.brief(b, 'inApp')
  }

  /** Until the pause ends nothing wakes Regent, posts or acts on its own; signals keep collecting. Held in memory only. */
  pause(ms: number): void {
    if (this.disposed) return
    if (this.pauseTimer !== null) this.d.clearTimer(this.pauseTimer)
    this.pausedUntil = this.d.now() + ms
    this.pauseTimer = this.d.setTimer(() => { this.resume() }, ms)
  }

  resume(): void {
    if (this.pauseTimer !== null) this.d.clearTimer(this.pauseTimer)
    this.pauseTimer = null
    this.pausedUntil = null
    if (this.disposed) return
    if (this.kept.length > 0) fireAndForget(this.flush(), 'proactive')
    const dueSignals = this.dueDuringPause
    const edits = this.editsDuringPause
    this.dueDuringPause = []
    this.editsDuringPause = []
    for (const sig of dueSignals) fireAndForget(this.special(sig), 'proactive')
    for (const e of edits) fireAndForget(this.wakeWith({ kind: 'offerEdit', of: [e.offerId] }, () => editWake(e.offerId, e.text)), 'proactive')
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

  turnEnded(): void {
    this.inFlight = Math.max(0, this.inFlight - 1)
    if (this.inFlight === 0) this.routine = null
  }

  /** The routine whose turn is running, for the gate's `routineAllowsInvestigate`; null when another turn may overlap it. */
  currentRoutine(): Routine | null { return this.inFlight === 1 ? this.routine : null }

  /**
   * A consent Regent rests on was withdrawn: its timers stop and what it was holding (waiting, batched,
   * kept signals, edits and routines due during a pause) is dropped. The minute tick keeps running.
   */
  quiet(): void {
    for (const t of [...this.recheckTimers, this.batchTimer, this.pauseTimer]) if (t !== null) this.d.clearTimer(t)
    this.recheckTimers.clear()
    this.batchTimer = null
    this.pauseTimer = null
    this.pausedUntil = null
    this.pending.clear()
    this.batch = []
    this.kept = []
    this.held = []
    this.dueDuringPause = []
    this.editsDuringPause = []
    // The running routine's turn loses what its routine allowed; the count still falls as turns end, so a routine woken meanwhile sees the overlap.
    this.routine = null
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    for (const t of this.recheckTimers) this.d.clearTimer(t)
    this.recheckTimers.clear()
    for (const t of [this.batchTimer, this.tickTimer, this.pauseTimer]) if (t !== null) this.d.clearTimer(t)
    this.batchTimer = null
    this.tickTimer = null
    this.pauseTimer = null
  }

  private paused(): boolean { return this.pausedUntil !== null && this.d.now() < this.pausedUntil }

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
      this.batchTimer = this.d.setTimer(() => { this.batchTimer = null; fireAndForget(this.flush(), 'proactive') }, this.d.batchMs ?? BATCH_MS)
    }
  }

  private async flush(): Promise<void> {
    const items = [...this.kept, ...this.batch]
    this.kept = []
    this.batch = []
    if (items.length === 0) return
    const reach = highestReach(items.map((i) => i.reach))
    let sent = false
    try {
      sent = await this.wakeWith({ kind: 'signals', of: items.map((i) => i.signal.kind) }, () => signalsWake(reach, this.snapshot(items.map((i) => i.signal))), null, signalsLabel(reach))
    } catch (e) {
      log.warn('proactive', 'waking Regent failed; the signals wait for the next wake', { error: errorMessage(e) })
    }
    if (!sent) this.kept = items.slice(-KEPT_MAX)
  }

  private async special(s: Signal): Promise<void> {
    const settings = this.d.settings()
    if (!settings.enabled) return
    if (this.paused() && (s.kind === 'routineDue' || s.kind === 'checkBackDue')) { this.dueDuringPause.push(s); return }
    if (s.kind === 'routineDue') {
      const routineId = s.subject.type === 'routine' ? s.subject.id : null
      const r = settings.routines.find((x) => x.id === routineId)
      if (r === undefined || !r.enabled) return
      await this.wakeWith({ kind: 'routine', of: [r.id] }, () => routineWake(r, this.snapshot([])), r)
      return
    }
    if (s.kind === 'checkBackDue') {
      const id = s.subject.type === 'checkBack' ? s.subject.id : s.id
      this.dueCheckBacks.push({ id, about: String(s.facts.about ?? '') })
      if (this.dueCheckBacks.length > 1) return
      await Promise.resolve()
      const due = this.dueCheckBacks
      this.dueCheckBacks = []
      await this.wakeCheckBacks(due)
      return
    }
    // A routine never joins: its wake carries the permission marker.
    if (this.dueCheckBacks.length > 0) { this.reviewWithCheckBacks = true; return }
    if (this.d.usagePaused()) return
    const snap = this.snapshot([])
    const builtAt = this.snapshotAt
    if (!snapshotChanged(this.lastReview, snap)) return
    if (await this.wakeWith({ kind: 'review', of: [] }, () => { this.snapshotAt = builtAt; return reviewWake(snap) })) this.lastReview = snap
  }

  private async wakeCheckBacks(due: { id: string; about: string }[]): Promise<void> {
    const joined = this.reviewWithCheckBacks
    this.reviewWithCheckBacks = false
    const snap = this.snapshot([])
    const builtAt = this.snapshotAt
    const review = joined && !this.d.usagePaused() && snapshotChanged(this.lastReview, snap)
    const ids = due.map((c) => c.id)
    const text = (): string => { this.snapshotAt = builtAt; return checkBacksWake(due, snap, review) }
    const sent = await this.wakeWith({ kind: 'checkBack', of: review ? [...ids, 'review'] : ids }, text, null, groupedCheckBackLabel(due.map((c) => c.about)))
    if (sent && review) this.lastReview = snap
  }

  /** Any wake that is not the routine's own clears the routine marker; the routine's sets it only when it is the one wake in flight. */
  private async wakeWith(what: WakeLogged, text: () => string, routine: Routine | null = null, shown?: string): Promise<boolean> {
    if (this.disposed || this.paused() || !this.d.allows('proactiveRegent')) return false
    this.routine = routine !== null && this.inFlight === 0 ? routine : null
    this.inFlight += 1
    try {
      // Only a wake whose text holds a snapshot moves the settled mark on.
      this.snapshotAt = null
      const body = text()
      log.info('proactive', 'wake', { ...what })
      await this.d.wake(body, shown)
      if (this.snapshotAt !== null) this.settledSince = this.snapshotAt
    } catch (e) {
      this.inFlight -= 1
      if (this.inFlight === 0) this.routine = null
      throw e
    }
    return true
  }

  private snapshot(signals: Signal[]): string {
    this.snapshotAt = this.d.now()
    return buildSnapshot({
      goals: this.d.goals.all(), items: this.d.itemStates(), offers: this.d.service.offers.all(), sessions: this.d.sessions(),
      signals, presence: this.d.presence(), now: this.d.now(), settledSince: this.settledSince ?? this.d.now() - SETTLED_FIRST_MS,
    })
  }

  /** Where the ladder sends something of this importance now; a person at the machine sees it in the app. */
  private ladder(subject: SubjectRef, importance: Importance): Reach {
    const signal: Signal = { id: 'ladder', kind: 'reviewDue', at: this.d.now(), subject, baseImportance: importance, facts: {} }
    const d = decide({ signal, importance, presence: this.d.presence(), seenAt: null, firstSeenAt: 0, settings: this.d.settings(), now: this.d.now() })
    return d.route === 'wake' ? d.reach : 'inApp'
  }

  /** Where something of this importance reaches the owner now: the offers' ladder, with Slack only when consented. */
  reachFor(importance: Importance): Reach {
    const r = this.ladder({ type: 'routine', id: 'notify' }, importance)
    return r === 'slack' && !this.d.allows('proactiveSlack') ? 'inApp' : r
  }

  private notifyOnFailure(offer: Offer): boolean { return this.d.settings().desktopNotifications && offer.importance !== 'minor' }

  private async deliver(offer: Offer, reach: Reach): Promise<void> {
    this.reachOf.set(offer.id, reach)
    if (this.paused()) {
      this.d.deliver.inApp(offer, offer.importance === 'urgent' && this.d.settings().desktopNotifications)
      return
    }
    if (reach === 'none') { this.held.push(offer); return }
    if (reach === 'slack' && this.d.allows('proactiveSlack')) {
      if (this.limiter.admit('slack', offer.importance, 'offer') === 'batch') { this.limiter.queue(offer.id); return }
      try {
        await this.d.deliver.slack(offer)
      } catch (e) {
        this.limiter.refund()
        log.warn('proactive', 'offer to Slack failed; showing it in the app', { error: errorMessage(e) })
        this.d.deliver.inApp(offer, this.notifyOnFailure(offer))
      }
      return
    }
    this.d.deliver.inApp(offer, this.d.presence().kind !== 'here' && this.d.settings().desktopNotifications)
  }

  private async deliverBatch(ids: string[]): Promise<void> {
    const offers = ids.flatMap((id) => { const o = this.d.service.offers.get(id); return o?.state === 'offered' ? [o] : [] })
    const s = this.d.settings()
    if (offers.length === 0 || !s.enabled || s.shadow) return
    if (this.d.allows('proactiveSlack')) {
      try {
        await this.d.deliver.slackBatch(offers)
        return
      } catch (e) {
        this.limiter.refund()
        log.warn('proactive', 'offers to Slack failed; showing them in the app', { error: errorMessage(e) })
      }
    }
    for (const o of offers) this.d.deliver.inApp(o, this.notifyOnFailure(o))
  }

  private answered(offer: Offer, t: Transition): void {
    if (offer.state === 'declined') this.declined(offer)
    if (t.effect === 'execute') {
      const s = this.d.settings()
      if (!s.enabled || s.shadow) {
        // Settled at once: a yes given while nothing may run is never spent later.
        if (s.enabled) this.activity('shadow', `Would have run: ${offer.summary}`, false, offer.id)
        this.d.service.apply(offer.id, { kind: 'report', text: s.enabled ? `Shadow mode: would have run ${offer.summary}` : 'Proactive mode is off: not run.' })
      } else fireAndForget(this.run(offer), 'proactive')
    }
    const answer = offer.answers.at(-1)?.answer
    if (t.effect === 'toRegent' && answer?.kind === 'edit') {
      const text = answer.text
      if (this.paused()) this.editsDuringPause.push({ offerId: offer.id, text })
      else fireAndForget(this.wakeWith({ kind: 'offerEdit', of: [offer.id] }, () => editWake(offer.id, text)), 'proactive')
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

  /** Only a run that did something is listed as done (and undoable); a refusal or failure is reported as what it was. */
  private async run(offer: Offer): Promise<void> {
    const out = await this.d.executor.executeOutcome(offer.id)
    if (!offer.autonomous) return
    if (out.ran) this.activity('autonomous', `${offer.summary}: ${out.text}`, true, offer.id)
    else this.activity('report', `Could not act: ${offer.summary}: ${out.text}`, false, offer.id)
  }

  private minute(): void {
    const now = this.d.now()
    for (const o of this.d.service.offers.all()) {
      if (o.state !== 'offered' || now < o.expiresAt) continue
      this.d.service.apply(o.id, { kind: 'expire' })
      this.held = this.held.filter((h) => h.id !== o.id)
    }
    if (this.paused()) return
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
