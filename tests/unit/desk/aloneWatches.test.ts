import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { DAY_MS } from '@shared/time'
import { recordWorld } from '../../fixtures/regentRecord'

const S1 = asSessionId('11111111-1111-4111-8111-111111111111')
const S2 = asSessionId('22222222-2222-4222-8222-222222222222')

let file: string
let now: number
const boot = () => recordWorld({ file, now: () => now }).record.watches

beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'apiary-watches-')), 'regent-sessions.json')
  now = Date.parse('2026-12-22T08:00:00Z')
})

describe("Regent's watches with no task", () => {
  it('outlive a restart with their quiet words, and follow /clear', () => {
    const first = boot()
    first.add(S1)
    first.setOpening(S1, 'all quiet')
    first.move(S1, S2)
    const again = boot()
    expect(again.has(S1)).toBe(false)
    expect(again.openingOf(S2)).toBe('all quiet')
    again.move(S1, S2)
    expect(again.has(S2)).toBe(true)
    again.remove(S2)
    expect(boot().list()).toEqual([])
  })

  it('go after 30 days without news, or sooner under a shorter retention, and whoever watches is told', () => {
    const w = boot()
    const dropped = vi.fn()
    w.onDropped(dropped)
    w.add(S1)
    w.add(S2)
    now += 20 * DAY_MS
    w.heard(S2)
    now += 11 * DAY_MS
    expect(w.pruneOlderThan(0)).toBe(1)
    expect(dropped).toHaveBeenCalledWith([S1])
    expect(w.pruneOlderThan(now - 7 * DAY_MS)).toBe(1)
    expect(boot().list()).toEqual([])
  })

  it('are at most 100: the one longest without news goes', () => {
    const w = boot()
    const dropped = vi.fn()
    w.onDropped(dropped)
    for (let i = 0; i < 100; i++) { now += 1; w.add(asSessionId(`s${String(i)}`)) }
    now += DAY_MS
    w.heard('s0' as typeof S1)
    w.add(S1)
    expect(w.list()).toHaveLength(100)
    expect(dropped).toHaveBeenCalledWith(['s1'])
    expect(w.has('s0')).toBe(true)
  })

  it('a damaged file or entry costs only itself', () => {
    writeFileSync(file, JSON.stringify({ version: 1, watches: [{ sessionId: S1, opening: 3, lastEventAt: now }, { sessionId: 7 }], messages: [{ id: 'x' }] }))
    expect(boot().list()).toEqual([{ sessionId: S1, opening: null, lastEventAt: now }])
    writeFileSync(file, 'nonsense')
    expect(boot().list()).toEqual([])
  })

  it('are all let go by a purge, and stay gone after a restart', () => {
    const watches = boot()
    watches.add(S1)
    watches.add(S2)
    const dropped = vi.fn()
    watches.onDropped(dropped)
    watches.clear()
    expect(dropped).toHaveBeenCalledExactlyOnceWith([S1, S2])
    expect(boot().list()).toEqual([])
  })
})
