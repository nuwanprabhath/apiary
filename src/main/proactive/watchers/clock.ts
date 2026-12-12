import { randomUUID } from 'node:crypto'
import type { CheckBack, Importance, Routine, Signal, SubjectRef } from '@shared/domain/proactive'
import type { CheckBacks, SignalSink } from '../ports'
import type { ProactiveStore } from '../proactiveStore'
import { dueRoutines, lastSlot, nextRun } from '../routineDue'

const MAX_SLEEP_MS = 5 * 60_000
const SETTLE_MS = 30_000
const REVIEW_ID = 'situation-review'

export interface ClockDeps {
  store: ProactiveStore
  routines: () => Routine[]
  sink: SignalSink
  onMissed: (r: Routine) => void
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  settleMs?: number
  reviewEveryMinutes: () => number
  inWorkHours: (at: Date) => boolean
}

interface Item { at: number; emit: () => void }

/** One timer for routines, check-backs and the periodic review; after a wake it settles, then runs what is overdue in time order. */
export class ProactiveClock implements CheckBacks {
  private timer: unknown = null
  private started = false
  private lastReview = 0
  /** Check-backs already signalled this run; a restart signals an overdue one again. */
  private readonly fired = new Set<string>()

  constructor(private readonly deps: ClockDeps) {}

  start(): void {
    this.started = true
    this.lastReview = this.deps.now()
    this.arm()
  }

  stop(): void {
    this.started = false
    this.cancel()
  }

  add(at: number, about: string, subject?: SubjectRef): CheckBack {
    const cb: CheckBack = subject === undefined ? { id: randomUUID(), at, about } : { id: randomUUID(), at, about, subject }
    this.deps.store.update((d) => ({ ...d, checkBacks: [...d.checkBacks, cb] }))
    if (this.started) this.arm()
    return cb
  }

  list(): CheckBack[] { return this.deps.store.read().checkBacks }

  done(id: string): void {
    this.fired.delete(id)
    this.deps.store.update((d) => ({ ...d, checkBacks: d.checkBacks.filter((c) => c.id !== id) }))
  }

  async resumed(): Promise<void> {
    this.cancel()
    await new Promise<void>((resolve) => { this.deps.setTimer(resolve, this.deps.settleMs ?? SETTLE_MS) })
    this.fire()
    if (this.started) this.arm()
  }

  private cancel(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer)
    this.timer = null
  }

  private arm(): void {
    this.cancel()
    this.timer = this.deps.setTimer(() => { this.timer = null; this.fire(); if (this.started) this.arm() }, this.delay())
  }

  private delay(): number {
    const now = this.deps.now()
    const date = new Date(now)
    const routines = this.deps.routines()
    const { due, missed } = dueRoutines(routines, this.deps.store.read().routineRuns, date)
    if (due.length + missed.length > 0) return 0
    let at = now + MAX_SLEEP_MS
    for (const r of routines) at = Math.min(at, nextRun(r, date)?.getTime() ?? at)
    for (const c of this.list()) if (!this.fired.has(c.id)) at = Math.min(at, c.at)
    if (this.deps.inWorkHours(date)) at = Math.min(at, this.lastReview + this.deps.reviewEveryMinutes() * 60_000)
    return Math.max(0, at - now)
  }

  private fire(): void {
    const now = this.deps.now()
    const date = new Date(now)
    const { due, missed } = dueRoutines(this.deps.routines(), this.deps.store.read().routineRuns, date)
    const ran = [...due, ...missed]
    if (ran.length > 0) {
      this.deps.store.update((d) => ({ ...d, routineRuns: { ...d.routineRuns, ...Object.fromEntries(ran.map((r) => [r.id, now])) } }))
    }
    const items: Item[] = []
    for (const r of missed) this.deps.onMissed(r)
    for (const r of due) {
      items.push({
        at: lastSlot(r, date)?.getTime() ?? now,
        emit: () => this.signal('routineDue', { type: 'routine', id: r.id }, 'important', { builtin: r.builtin ?? '', deliverBy: r.deliverBy ?? '' }),
      })
    }
    for (const c of this.list()) {
      if (c.at > now || this.fired.has(c.id)) continue
      this.fired.add(c.id)
      items.push({ at: c.at, emit: () => this.signal('checkBackDue', { type: 'checkBack', id: c.id }, 'important', {}) })
    }
    items.sort((a, b) => a.at - b.at)
    for (const i of items) i.emit()
    if (now - this.lastReview >= this.deps.reviewEveryMinutes() * 60_000 && this.deps.inWorkHours(date)) {
      this.lastReview = now
      this.signal('reviewDue', { type: 'routine', id: REVIEW_ID }, 'minor', {})
    }
  }

  private signal(kind: Signal['kind'], subject: SubjectRef, baseImportance: Importance, facts: Signal['facts']): void {
    this.deps.sink({ id: randomUUID(), kind, at: this.deps.now(), subject, baseImportance, facts })
  }
}
