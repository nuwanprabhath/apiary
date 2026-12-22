import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Routine, Signal } from '@shared/domain/proactive'
import { ProactiveClock, type ClockDeps } from '../../../src/main/proactive/watchers/clock'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const NOON = new Date(2026, 11, 14, 12, 0).getTime()
const routine = (id: string, time: string): Routine => ({ id, name: id, enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time, instructions: 'x', allowsInvestigate: false })

let dir: string
let signals: Signal[]
let missed: string[]
let store: ProactiveStore
let routines: Routine[]
let inHours: boolean
let delays: number[]

const make = (over: Partial<ClockDeps> = {}): ProactiveClock => new ProactiveClock({
  store, routines: () => routines, sink: (s) => signals.push(s), onMissed: (r) => missed.push(r.id),
  now: () => Date.now(), setTimer: (fn, ms) => { delays.push(ms); return setTimeout(fn, ms) }, clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  reviewEveryMinutes: () => 30, inWorkHours: () => inHours, ...over,
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOON)
  dir = mkdtempSync(join(tmpdir(), 'clock-'))
  store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  signals = []
  missed = []
  routines = []
  inHours = false
  delays = []
})
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })

const kinds = (): string[] => signals.map((s) => s.kind)

describe('ProactiveClock', () => {
  it('arms one timer at the earliest item, capped at 5 minutes', () => {
    const c = make()
    routines = [routine('late', '23:00')]
    store.update((d) => ({ ...d, routineRuns: { late: NOON - 1 } }))
    c.start()
    expect(delays.at(-1)).toBe(5 * 60_000)
    c.stop()
    c.add(NOON + 60_000, 'soon')
    c.start()
    expect(delays.at(-1)).toBe(60_000)
    c.stop()
  })

  it('a check-back fires once; done removes it from the store', () => {
    const c = make()
    const cb = c.add(NOON + 1000, 'look again', { type: 'session', id: 's1' })
    c.start()
    vi.advanceTimersByTime(10 * 60_000)
    expect(signals.filter((s) => s.kind === 'checkBackDue')).toHaveLength(1)
    expect(signals[0]?.subject).toEqual({ type: 'checkBack', id: cb.id })
    c.done(cb.id)
    expect(c.list()).toHaveLength(0)
    expect(store.read().checkBacks).toHaveLength(0)
    c.stop()
  })

  it('reviews every interval, only in work hours', () => {
    inHours = true
    const c = make()
    c.start()
    vi.advanceTimersByTime(65 * 60_000)
    expect(kinds().filter((k) => k === 'reviewDue').length).toBeGreaterThanOrEqual(2)
    expect(signals[0]?.subject).toEqual({ type: 'routine', id: 'situation-review' })
    inHours = false
    signals.length = 0
    vi.advanceTimersByTime(65 * 60_000)
    expect(kinds()).not.toContain('reviewDue')
    c.stop()
  })

  it('after wake it settles, then fires overdue items once each in time order', async () => {
    const c = make({ settleMs: 30_000 })
    routines = [routine('r1', '11:00')]
    c.add(NOON - 3 * 60_000, 'b')
    c.add(NOON - 5 * 60_000, 'a')
    const ids = c.list().map((x) => x.id)
    c.start()
    const p = c.resumed()
    await vi.advanceTimersByTimeAsync(29_000)
    expect(signals).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(2_000)
    await p
    expect(signals.map((s) => s.kind)).toEqual(['routineDue', 'checkBackDue', 'checkBackDue'])
    expect(signals.slice(1).map((s) => (s.subject as { id: string }).id)).toEqual([ids[1], ids[0]])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signals).toHaveLength(3)
    c.stop()
  })

  it('a routine over 2 h late is reported missed, not fired', () => {
    routines = [routine('old', '08:00')]
    const c = make()
    c.start()
    vi.advanceTimersByTime(1000)
    expect(missed).toEqual(['old'])
    expect(kinds()).not.toContain('routineDue')
    c.stop()
  })

  it('last-run times persist across a new clock over the same store', () => {
    routines = [routine('r1', '11:00')]
    const a = make()
    a.start()
    vi.advanceTimersByTime(1000)
    a.stop()
    expect(kinds()).toEqual(['routineDue'])
    const b = make()
    b.start()
    vi.advanceTimersByTime(1000)
    b.stop()
    expect(kinds()).toEqual(['routineDue'])
  })

  describe('settle wait', () => {
    it('stop during the wait prevents the fire', async () => {
      const c = make({ settleMs: 30_000 })
      c.add(NOON - 1000, 'x')
      c.start()
      const p = c.resumed()
      await vi.advanceTimersByTimeAsync(10_000)
      c.stop()
      await p
      await vi.advanceTimersByTimeAsync(60_000)
      expect(signals).toHaveLength(0)
    })

    it('a second resumed restarts the one wait and fires once', async () => {
      const c = make({ settleMs: 30_000 })
      c.add(NOON - 1000, 'x')
      c.start()
      const p1 = c.resumed()
      await vi.advanceTimersByTimeAsync(20_000)
      const p2 = c.resumed()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(signals).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(11_000)
      await Promise.all([p1, p2])
      expect(kinds()).toEqual(['checkBackDue'])
      c.stop()
    })

    it('an add during the wait does not fire before it ends', async () => {
      const c = make({ settleMs: 30_000 })
      c.start()
      const p = c.resumed()
      await vi.advanceTimersByTimeAsync(5_000)
      c.add(Date.now() - 1, 'late')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(signals).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(20_000)
      await p
      expect(kinds()).toEqual(['checkBackDue'])
      c.stop()
    })

    it('resumed before start does nothing', async () => {
      const c = make()
      c.add(NOON - 1000, 'x')
      await c.resumed()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(signals).toHaveLength(0)
      expect(delays).toHaveLength(0)
    })
  })

  describe('joining what falls due together', () => {
    const REVIEW_AT = NOON + 30 * 60_000
    const ids = (): string[] => signals.map((s) => (s.subject as { id: string }).id)

    it('a review due now takes the check-backs due within 30 s with it, check-backs first', () => {
      inHours = true
      const c = make()
      c.start()
      const near = c.add(REVIEW_AT + 3000, 'near')
      const edge = c.add(REVIEW_AT + 30_000, 'edge')
      const far = c.add(REVIEW_AT + 30_001, 'far')
      vi.advanceTimersByTime(30 * 60_000)
      expect(kinds()).toEqual(['checkBackDue', 'checkBackDue', 'reviewDue'])
      expect(ids()).toEqual([near.id, edge.id, 'situation-review'])
      expect(c.list().map((x) => x.id)).toEqual([far.id])
      vi.advanceTimersByTime(30_001)
      expect(ids().slice(3)).toEqual([far.id])
      c.stop()
    })

    it('a check-back due now pulls in the next one and the review due within 30 s, each once', () => {
      inHours = true
      const c = make()
      c.start()
      const first = c.add(REVIEW_AT - 20_000, 'first')
      const second = c.add(REVIEW_AT - 5000, 'second')
      vi.advanceTimersByTime(30 * 60_000 - 20_000)
      expect(ids()).toEqual([first.id, second.id, 'situation-review'])
      vi.advanceTimersByTime(60_000)
      expect(signals).toHaveLength(3)
      c.stop()
    })

    it('a review outside work hours is not pulled in', () => {
      const c = make()
      c.start()
      c.add(REVIEW_AT, 'x')
      vi.advanceTimersByTime(31 * 60_000)
      expect(kinds()).toEqual(['checkBackDue'])
      c.stop()
    })

    it('a routine falling due pulls nothing in early', () => {
      routines = [routine('r1', '12:00')]
      const c = make()
      c.add(NOON + 10_000, 'soon')
      c.start()
      vi.advanceTimersByTime(9000)
      expect(kinds()).toEqual(['routineDue'])
      vi.advanceTimersByTime(1000)
      expect(kinds()).toEqual(['routineDue', 'checkBackDue'])
      c.stop()
    })

    it('a check-back whose signal threw is not pulled in before its retry time', () => {
      let failing = true
      const c = make({ sink: (s) => { if (failing) throw new Error('boom'); signals.push(s) } })
      const failed = c.add(NOON, 'a')
      c.start()
      vi.advanceTimersByTime(0)
      failing = false
      const other = c.add(NOON + 50_000, 'b')
      vi.advanceTimersByTime(50_000)
      expect(ids()).toEqual([other.id])
      vi.advanceTimersByTime(10_000)
      expect(ids()).toEqual([other.id, failed.id])
      c.stop()
    })
  })

  it('a sink that throws for the first item still gets the later ones', () => {
    let calls = 0
    const c = make({ sink: (s) => { calls += 1; if (calls === 1) throw new Error('boom'); signals.push(s) } })
    c.add(NOON - 2000, 'a')
    c.add(NOON - 1000, 'b')
    c.start()
    vi.advanceTimersByTime(1000)
    expect(signals).toHaveLength(1)
    expect(calls).toBe(2)
    c.stop()
  })

  it('a routine missed across midnight is reported, one within the window is fired', () => {
    vi.setSystemTime(new Date(2026, 11, 15, 0, 30).getTime())
    routines = [routine('late-night', '23:00'), routine('early-evening', '20:00')]
    const c = make()
    c.start()
    vi.advanceTimersByTime(1000)
    expect(kinds()).toEqual(['routineDue'])
    expect(missed).toEqual(['early-evening'])
    c.stop()
  })

  it.each([0, Number.NaN])('a review interval of %s is floored and does not spin', (every) => {
    inHours = true
    const c = make({ reviewEveryMinutes: () => every })
    c.start()
    vi.advanceTimersByTime(65 * 60_000)
    const n = kinds().filter((k) => k === 'reviewDue').length
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThanOrEqual(65)
    c.stop()
  })

  it('an overdue check-back that is not done fires once across many ticks', () => {
    const c = make()
    c.add(NOON - 1000, 'x')
    c.start()
    vi.advanceTimersByTime(20 * 60_000)
    expect(kinds()).toEqual(['checkBackDue'])
    c.stop()
  })

  it('a fresh clock over the same store fires nothing for a check-back that already fired', () => {
    const a = make()
    a.add(NOON - 1000, 'x')
    a.start()
    vi.advanceTimersByTime(1000)
    a.stop()
    expect(store.read().checkBacks).toHaveLength(0)
    const b = make()
    b.start()
    vi.advanceTimersByTime(10 * 60_000)
    b.stop()
    expect(kinds()).toEqual(['checkBackDue'])
  })

  it('on start a check-back more than 12 hours overdue is dropped, not fired', () => {
    const c = make()
    c.add(NOON - 13 * 3_600_000, 'old')
    const fresh = c.add(NOON - 3_600_000, 'recent')
    c.start()
    vi.advanceTimersByTime(1000)
    c.stop()
    expect(kinds()).toEqual(['checkBackDue'])
    expect(signals[0]?.subject).toEqual({ type: 'checkBack', id: fresh.id })
    expect(store.read().checkBacks).toHaveLength(0)
  })

  it('a store that cannot record a routine run keeps the clock going: check-backs still fire and it re-arms', () => {
    const c = make()
    routines = [routine('daily', '12:00')]
    c.add(NOON + 1000, 'look again')
    const real = store.update.bind(store)
    let failing = true
    vi.spyOn(store, 'update').mockImplementation((fn) => { if (failing) throw new Error('disk full'); real(fn) })
    c.start()
    vi.advanceTimersByTime(2000)
    // The routine is not signalled while its run cannot be recorded, or it would fire again on every tick.
    expect(kinds()).toEqual(['checkBackDue'])
    failing = false
    vi.advanceTimersByTime(5 * 60_000)
    c.stop()
    expect([...kinds(), ...missed.map(() => 'missed')]).toContain('routineDue')
  })
})
