import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { takeTurn, verdict, type RoomSample } from '../../scripts/agents/room.mjs'

const EASY: RoomSample = { cpu: 45, freeMemory: 60, pressure: 1, swapOutMb: 0, diskGb: 25 }
/** Three minutes of readings, the last minute of them changed. */
const readings = (lately: Partial<RoomSample> = {}, before: Partial<RoomSample> = {}): RoomSample[] =>
  Array.from({ length: 12 }, (_, i) => ({ ...EASY, ...(i < 8 ? before : lately) }))
const agents = 8

describe('how many agents the Mac has room for', () => {
  it('asks for more only after three steady minutes with room', () => {
    expect(verdict(readings(), { agents })).toMatchObject({ state: 'more', by: 3 })
    expect(verdict(readings().slice(1), { agents }).state).toBe('hold')
  })

  it('adds fewer the less is free, by the lowest memory seen', () => {
    expect(verdict(readings({}, { freeMemory: 45 }), { agents })).toMatchObject({ state: 'more', by: 1 })
    expect(verdict(readings({}, { freeMemory: 42 }), { agents }).state).toBe('hold')
    expect(verdict(readings({ cpu: 68 }, { cpu: 68 }), { agents })).toMatchObject({ state: 'more', by: 1 })
  })

  it('never goes past the number that crashed the Mac, however idle it looks', () => {
    expect(verdict(readings(), { agents: 13 })).toMatchObject({ state: 'more', by: 1 })
    expect(verdict(readings(), { agents: 14 }).state).toBe('hold')
  })

  it('does not add agents that would only wait for GitHub', () => {
    expect(verdict(readings(), { agents, waitingChecks: 4 }).state).toBe('hold')
  })

  it('takes one away when memory stays short for a minute, not for one reading', () => {
    expect(verdict(readings({ freeMemory: 20 }), { agents })).toMatchObject({ state: 'fewer', by: 1 })
    expect(verdict([...readings().slice(1), { ...EASY, freeMemory: 20 }], { agents }).state).not.toBe('fewer')
    expect(verdict(readings({ pressure: 2 }), { agents }).state).toBe('fewer')
    expect(verdict(readings({ swapOutMb: 100, freeMemory: 38 }), { agents }).state).toBe('fewer')
    expect(verdict(readings({ diskGb: 8 }), { agents }).state).toBe('fewer')
  })

  it('takes one away for a busy processor only after three minutes of it', () => {
    expect(verdict(readings({ cpu: 97 }, { cpu: 95 }), { agents }).state).toBe('fewer')
    expect(verdict(readings({ cpu: 100 }), { agents }).state).toBe('hold')
  })

  it('stops two at the first reading that is dangerous', () => {
    expect(verdict([{ ...EASY, pressure: 4 }], { agents })).toMatchObject({ state: 'stop', by: 2 })
    expect(verdict([{ ...EASY, freeMemory: 8 }], { agents }).state).toBe('stop')
    expect(verdict([{ ...EASY, diskGb: 3 }], { agents }).state).toBe('stop')
  })
})

describe('turns for heavy checks', () => {
  /** Above any process id macOS or Linux gives. */
  const DEAD = 2 ** 30
  let dir = ''
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'agent-turns-')) })
  afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })

  it('are given to two at a time, and one given back is there for the next', () => {
    const [first, second] = [takeTurn(dir, process.pid), takeTurn(dir, process.pid)]
    expect(new Set([first, second]).size).toBe(2)
    expect(takeTurn(dir, process.pid)).toBeNull()
    rmSync(second ?? '')
    expect(takeTurn(dir, process.pid)).toBe(second)
    expect(readdirSync(dir)).toHaveLength(2)
  })

  it('are timed by one clock, so one that differs from the file system\'s ends none early', () => {
    vi.useFakeTimers({ now: Date.now() + 3 * 24 * 60 * 60_000, toFake: ['Date'] })
    expect(takeTurn(dir, process.pid, 1)).not.toBeNull()
    expect(takeTurn(dir, process.pid, 1)).toBeNull()
  })

  it('do not stay with a check that died or hangs', () => {
    takeTurn(dir, DEAD, 1)
    const taken = takeTurn(dir, process.pid, 1)
    expect(taken).not.toBeNull()
    expect(takeTurn(dir, process.pid, 1)).toBeNull()
    utimesSync(taken ?? '', new Date(0), new Date(0))
    expect(takeTurn(dir, process.pid, 1)).toBe(taken)
  })
})
