import { describe, expect, it } from 'vitest'
import type { ResidentAttention } from '@shared/domain/residents'
import {
  RECOVERY_LIMIT, RECOVERY_WINDOW_MS, RESTART_DELAY_MS, ResidentRecovery, recoveryNote, type ResidentRecovered,
} from '../../../src/main/residents/residentRecovery'

function recovery(o: { refuse?: boolean; serving?: Set<string> } = {}) {
  const clock = { now: 0 }
  const scheduled: { fn: () => void; ms: number }[] = []
  const notes: { id: string; label: string; text: string; origin: 'note' | 'slack' }[] = []
  const attention: { id: string; attention: ResidentAttention }[] = []
  const heard: ResidentRecovered[] = []
  const r = new ResidentRecovery({
    now: () => clock.now,
    outside: { note: (id, n) => { if (o.refuse === true) throw new Error('Regent is not enabled'); notes.push({ id, ...n, origin: n.origin ?? 'note' }) } },
    desk: () => ({ slack: { servesOpenTask: (id) => o.serving?.has(id) ?? false } }),
    setAttention: (id, a) => { attention.push({ id, attention: a }) },
    schedule: (fn, ms) => { scheduled.push({ fn, ms }) },
  })
  r.onRecovered((e) => { heard.push(e) })
  const runAll = (): void => { for (const s of scheduled.splice(0)) s.fn() }
  return { r, clock, scheduled, notes, attention, heard, runAll }
}

describe('resident recovery after a memory kill', () => {
  it('starts the resident again after a breath, with a note saying what was lost and what to do', () => {
    const w = recovery()
    w.r.killed('regent', 'Regent', 'memory')
    expect(w.scheduled.map((s) => s.ms)).toEqual([RESTART_DELAY_MS])
    expect(w.notes).toEqual([])
    w.runAll()
    expect(w.notes).toHaveLength(1)
    expect(w.notes[0]?.id).toBe('regent')
    expect(w.notes[0]?.text).toContain("the system's out-of-memory killer")
    expect(w.notes[0]?.text).toContain('start_session')
    expect(w.heard).toEqual([{ residentId: 'regent', name: 'Regent', cause: 'memory', restarted: true, tooOften: false, at: 0 }])
  })

  it('the note carries on an open Slack task (slack origin) only when the resident works for one; otherwise it is a gated note', () => {
    const w = recovery({ serving: new Set(['regent']) })
    w.r.killed('regent', 'Regent', 'memory')
    w.r.killed('scout', 'Scout', 'memory')
    w.runAll()
    expect(w.notes.map((n) => [n.id, n.origin])).toEqual([['regent', 'slack'], ['scout', 'note']])
  })

  it(`stops trying after ${String(RECOVERY_LIMIT)} kills in 30 minutes, and says why on its badge; an old kill no longer counts`, () => {
    const w = recovery()
    for (let i = 0; i < RECOVERY_LIMIT; i++) { w.clock.now = i * 60_000; w.r.killed('regent', 'Regent', 'memory'); w.runAll() }
    expect(w.notes).toHaveLength(RECOVERY_LIMIT)
    w.clock.now = RECOVERY_LIMIT * 60_000
    w.r.killed('regent', 'Regent', 'outside')
    expect(w.scheduled).toEqual([])
    expect(w.attention[0]?.attention.summary).toContain('not restarted')
    expect(w.heard.at(-1)).toMatchObject({ restarted: false, tooOften: true })
    w.clock.now = RECOVERY_WINDOW_MS + RECOVERY_LIMIT * 60_000
    w.r.killed('regent', 'Regent', 'memory')
    w.runAll()
    expect(w.heard.at(-1)).toMatchObject({ restarted: true })
  })

  it('a resident that may not run now (disabled) is reported as not restarted, not as killed too often', () => {
    const w = recovery({ refuse: true })
    w.r.killed('mr', 'MR desk', 'outside')
    w.runAll()
    expect(w.heard).toEqual([{ residentId: 'mr', name: 'MR desk', cause: 'outside', restarted: false, tooOften: false, at: 0 }])
  })

  it('the note counts the restart and names a kill from outside', () => {
    expect(recoveryNote('outside', 0, 2)).toContain('restart 2 of 3')
    expect(recoveryNote('outside', 0, 2)).toContain('SIGKILL')
  })
})
