import { mkdtempSync } from 'node:fs'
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
afterEach(() => { vi.useRealTimers() })

const kinds = (): string[] => signals.map((s) => s.kind)

describe('ProactiveClock', () => {
  it('arms one timer at the earliest item, capped at 5 minutes', () => {
    const c = make()
    routines = [routine('late', '23:00')]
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
    const p = c.resumed()
    await vi.advanceTimersByTimeAsync(29_000)
    expect(signals).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(2_000)
    await p
    expect(signals.map((s) => s.kind)).toEqual(['routineDue', 'checkBackDue', 'checkBackDue'])
    const ids = c.list().map((x) => x.id)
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
})
