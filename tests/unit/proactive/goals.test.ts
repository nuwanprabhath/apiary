import { describe, expect, it, vi } from 'vitest'
import type { ProactiveData } from '../../../src/main/proactive/proactiveStore'
import { GoalBoardImpl } from '../../../src/main/proactive/goals'

const P1 = { type: 'pipeline' as const, project: 'g/p', id: 1 }
const P2 = { type: 'pipeline' as const, project: 'g/p', id: 2 }

function board() {
  let data = { goals: [] } as unknown as ProactiveData
  const store = { read: () => data, update: (fn: (d: ProactiveData) => ProactiveData) => { data = fn(data) } }
  const onChange = vi.fn()
  return { b: new GoalBoardImpl(store as never, () => Date.UTC(2026, 11, 14, 12), onChange), onChange }
}

describe('the goal board', () => {
  it('an inferred goal is marked inferred and the board announces the change', () => {
    const { b, onChange } = board()
    expect(b.track({ title: 'Ship it', sources: [], watching: [P1], inferred: true }).status).toBe('inferred')
    expect(onChange).toHaveBeenCalled()
  })
  it('the same title with an overlapping subject merges into the existing goal', () => {
    const { b } = board()
    const first = b.track({ title: 'Ship it', sources: [], watching: [P1], inferred: false })
    const again = b.track({ title: 'ship it', sources: [], watching: [P1, P2], inferred: true })
    expect(again.id).toBe(first.id)
    expect(again.watching).toHaveLength(2)
    expect(again.status).toBe('confirmed')
    expect(b.all()).toHaveLength(1)
  })
  it('watch on an unknown id returns a sentence', () => {
    expect(typeof board().b.watch('nope', P1)).toBe('string')
  })
  it('watched excludes done and dismissed goals', () => {
    const { b } = board()
    const g = b.track({ title: 'A', sources: [], watching: [P1], inferred: false })
    b.track({ title: 'B', sources: [], watching: [P2], inferred: false })
    b.update(g.id, { status: 'done' })
    expect(b.watched()).toEqual([P2])
  })
  it('dueToday is true only for an item of a goal whose deadline is today', () => {
    const { b } = board()
    const now = new Date(2026, 5, 1, 9)
    b.track({ title: 'A', deadline: new Date(2026, 5, 1, 17).getTime(), sources: [], watching: [P1], inferred: false })
    b.track({ title: 'B', deadline: new Date(2026, 5, 2, 17).getTime(), sources: [], watching: [P2], inferred: false })
    expect(b.dueToday(P1, now)).toBe(true)
    expect(b.dueToday(P2, now)).toBe(false)
  })
  it('a standing goal is never inferred', () => {
    const { b } = board()
    const g = b.track({ title: 'Daily check', sources: [], watching: [], inferred: true, standing: { routineId: 'r1' } })
    expect(g.status).toBe('confirmed')
    expect(g.standing).toEqual({ routineId: 'r1' })
  })
})
