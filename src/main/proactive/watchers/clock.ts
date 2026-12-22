import { randomUUID } from 'node:crypto'
import type { CheckBack, Importance, Routine, Signal, SubjectRef } from '@shared/domain/proactive'
import { errorMessage } from '@shared/errors'
import { log } from '../../log/logger'
import type { CheckBacks, SignalSink } from '../ports'
import type { ProactiveStore } from '../proactiveStore'
import { dueRoutines, lastSlot, nextRun } from '../routineDue'

const MAX_SLEEP_MS = 5 * 60_000
const SETTLE_MS = 30_000
const RETRY_MS = 60_000
/** Check-backs and the review this close together share one wake: apart they are two turns over the same snapshot. */
const JOIN_MS = 30_000
const DEFAULT_REVIEW_MINUTES = 30
const STALE_CHECK_BACK_MS = 12 * 3_600_000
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
  /** The one pending wait: the next tick, or the settle wait after a wake. */
  private timer: unknown = null
  private settling: (() => void) | null = null
  private started = false
  private lastReview = 0
  /** Check-backs already signalled this run; a restart signals an overdue one again. Pruned to the stored ids on each fire. */
  private readonly fired = new Set<string>()
  /** Check-backs whose signal threw, with when: retried after `RETRY_MS`, not at once. */
  private readonly failed = new Map<string, number>()

  constructor(private readonly deps: ClockDeps) {}

  start(): void {
    this.started = true
    this.lastReview = this.deps.now()
    this.dropStale()
    this.arm()
  }

  /** A check-back this long overdue at start is from a run that never retired it; firing it now would only confuse. */
  private dropStale(): void {
    const cutoff = this.deps.now() - STALE_CHECK_BACK_MS
    const stale = this.list().filter((c) => c.at < cutoff)
    if (stale.length === 0) return
    log.info('proactive', 'dropped check-backs overdue by more than 12 hours', { count: stale.length, ids: stale.map((c) => c.id) })
    const ids = new Set(stale.map((c) => c.id))
    this.deps.store.update((d) => ({ ...d, checkBacks: d.checkBacks.filter((c) => !ids.has(c.id)) }))
  }

  stop(): void {
    this.started = false
    this.cancel()
  }

  add(at: number, about: string, subject?: SubjectRef): CheckBack {
    const cb: CheckBack = subject === undefined ? { id: randomUUID(), at, about } : { id: randomUUID(), at, about, subject }
    this.deps.store.update((d) => ({ ...d, checkBacks: [...d.checkBacks, cb] }))
    if (this.started && this.settling === null) this.arm()
    return cb
  }

  list(): CheckBack[] { return this.deps.store.read().checkBacks }

  done(id: string): void {
    this.fired.delete(id)
    this.failed.delete(id)
    this.deps.store.update((d) => ({ ...d, checkBacks: d.checkBacks.filter((c) => c.id !== id) }))
  }

  /** Waits for the machine to settle, then fires what is overdue once. A stop, or a second call, ends this wait without firing. */
  async resumed(): Promise<void> {
    if (!this.started) return
    this.cancel()
    await new Promise<void>((resolve) => {
      const finish = (): void => { if (this.settling === finish) this.settling = null; resolve() }
      this.settling = finish
      this.timer = this.deps.setTimer(() => {
        this.timer = null
        finish()
        this.fire()
        if (this.started) this.arm()
      }, this.deps.settleMs ?? SETTLE_MS)
    })
  }

  private cancel(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer)
    this.timer = null
    const s = this.settling
    this.settling = null
    s?.()
  }

  private arm(): void {
    this.cancel()
    this.timer = this.deps.setTimer(() => { this.timer = null; this.fire(); if (this.started) this.arm() }, this.delay())
  }

  private reviewMs(): number {
    const v = this.deps.reviewEveryMinutes()
    return Math.max(1, Number.isFinite(v) ? v : DEFAULT_REVIEW_MINUTES) * 60_000
  }

  private delay(): number {
    const now = this.deps.now()
    const date = new Date(now)
    const routines = this.deps.routines()
    const { due, missed } = dueRoutines(routines, this.deps.store.read().routineRuns, date)
    if (due.length + missed.length > 0) return 0
    let at = now + MAX_SLEEP_MS
    for (const r of routines) at = Math.min(at, nextRun(r, date)?.getTime() ?? at)
    for (const c of this.list()) {
      if (this.fired.has(c.id)) continue
      const failedAt = this.failed.get(c.id)
      at = Math.min(at, failedAt === undefined ? c.at : Math.max(c.at, failedAt + RETRY_MS))
    }
    if (this.deps.inWorkHours(date)) at = Math.min(at, this.lastReview + this.reviewMs())
    return Math.max(0, at - now)
  }

  private fire(): void {
    const now = this.deps.now()
    const date = new Date(now)
    const stored = this.list()
    const ids = new Set(stored.map((c) => c.id))
    for (const id of this.fired) if (!ids.has(id)) this.fired.delete(id)
    for (const id of this.failed.keys()) if (!ids.has(id)) this.failed.delete(id)

    const { due, missed } = dueRoutines(this.deps.routines(), this.deps.store.read().routineRuns, date)
    const ran = [...due, ...missed]
    // Recorded before the signal goes out: a sink that throws must not make the routine fire again on every tick.
    // A run that cannot be recorded is not signalled either, for the same reason; the next tick tries again.
    const recorded = ran.length === 0 || this.isolated('routine runs', () => {
      this.deps.store.update((d) => ({ ...d, routineRuns: { ...d.routineRuns, ...Object.fromEntries(ran.map((r) => [r.id, now])) } }))
    })
    const items: Item[] = []
    for (const r of recorded ? missed : []) this.isolated('missed routine', () => { this.deps.onMissed(r) })
    for (const r of recorded ? due : []) {
      items.push({
        at: lastSlot(r, date)?.getTime() ?? now,
        emit: () => { this.signal('routineDue', { type: 'routine', id: r.id }, 'important', { builtin: r.builtin ?? '', deliverBy: r.deliverBy ?? '' }) },
      })
    }
    const waiting = stored.filter((c) => {
      const failedAt = this.failed.get(c.id)
      return !this.fired.has(c.id) && (failedAt === undefined || now >= failedAt + RETRY_MS)
    })
    const reviewAt = this.lastReview + this.reviewMs()
    const reviewable = this.deps.inWorkHours(date)
    // Only something already due pulls the near ones in; a routine never does.
    const joinUntil = waiting.some((c) => c.at <= now) || (reviewable && reviewAt <= now) ? now + JOIN_MS : now
    for (const c of waiting) {
      if (c.at > joinUntil) continue
      items.push({
        at: c.at,
        emit: () => {
          this.signal('checkBackDue', { type: 'checkBack', id: c.id }, 'important', {})
          this.fired.add(c.id)
          this.failed.delete(c.id)
          // Retired once handed over, so a restart cannot fire it again; if the store cannot write, `fired` still holds it for this run.
          this.isolated('check-back removal', () => { this.deps.store.update((d) => ({ ...d, checkBacks: d.checkBacks.filter((x) => x.id !== c.id) })) })
        },
      })
      this.failed.set(c.id, now)
    }
    items.sort((a, b) => a.at - b.at)
    for (const i of items) this.isolated('signal', i.emit)
    if (reviewable && reviewAt <= joinUntil) {
      this.lastReview = now
      this.isolated('review signal', () => { this.signal('reviewDue', { type: 'routine', id: REVIEW_ID }, 'minor', {}) })
    }
  }

  /** Runs `fn`, logging a throw; false when it threw. */
  private isolated(what: string, fn: () => void): boolean {
    try {
      fn()
      return true
    } catch (e) {
      log.warn('proactive', `clock ${what} failed`, { error: errorMessage(e) })
      return false
    }
  }

  private signal(kind: Signal['kind'], subject: SubjectRef, baseImportance: Importance, facts: Signal['facts']): void {
    this.deps.sink({ id: randomUUID(), kind, at: this.deps.now(), subject, baseImportance, facts })
  }
}
