import { describe, expect, it } from 'vitest'
import type { Routine } from '@shared/domain/proactive'
import { dueRoutines, nextRun } from '../../../src/main/proactive/routineDue'

const r: Routine = { id: 'morning-triage', name: 'Triage', enabled: true, days: [1, 2, 3, 4, 5], time: '06:00', deliverBy: '06:45', instructions: 'x', builtin: 'morningTriage', allowsInvestigate: true }
const mon = (h: number, m = 0): Date => new Date(2026, 11, 14, h, m)

describe('routine timing', () => {
  it('next run is today 06:00 before it, Tuesday after it, Monday after Friday', () => {
    expect(nextRun(r, mon(5))?.getTime()).toBe(mon(6).getTime())
    expect(nextRun(r, mon(7))?.getDate()).toBe(15)
    expect(nextRun(r, new Date(2026, 11, 18, 7))?.getDate()).toBe(21)
  })
  it('a disabled routine never runs', () => { expect(nextRun({ ...r, enabled: false }, mon(5))).toBeNull() })
  it('due once at its time, not again the same day', () => {
    expect(dueRoutines([r], {}, mon(6, 1)).due).toHaveLength(1)
    expect(dueRoutines([r], { 'morning-triage': mon(6, 1).getTime() }, mon(6, 30)).due).toHaveLength(0)
  })
  it('more than 2 h late is missed, not due', () => {
    const x = dueRoutines([r], {}, mon(8, 30))
    expect(x.due).toHaveLength(0)
    expect(x.missed).toHaveLength(1)
  })
})
