import { describe, expect, it, vi } from 'vitest'
import type { Goal } from '@shared/domain/proactive'
import { GoalBoardImpl, type GoalStore } from '../../../src/main/proactive/goals'

const P1 = { type: 'pipeline' as const, project: 'g/p', id: 1 }
const P2 = { type: 'pipeline' as const, project: 'g/p', id: 2 }
const A = { type: 'mr' as const, project: 'g/a', iid: 1 }

function board() {
  let goals: Goal[] = []
  const store = {
    read: () => ({ goals }),
    update: (fn: (d: { goals: Goal[] }) => { goals: Goal[] }) => { goals = fn({ goals }).goals },
  } satisfies GoalStore
  const onChange = vi.fn()
  return { b: new GoalBoardImpl(store, () => Date.UTC(2026, 11, 14, 12), onChange), onChange }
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

describe('the goal board rules', () => {
  it('an empty watching merges only into an open goal that also watches nothing', () => {
    const { b } = board()
    const withA = b.track({ title: 'Fix build', sources: [], watching: [A], inferred: false })
    const bare = b.track({ title: 'Fix build', sources: [], watching: [], inferred: false })
    expect(bare.id).not.toBe(withA.id)
    expect(b.track({ title: 'fix build', sources: [], watching: [], inferred: false }).id).toBe(bare.id)
    expect(b.all()).toHaveLength(2)
  })
  it('track returns a matching dismissed goal unchanged instead of reopening or duplicating it', () => {
    const { b } = board()
    const g = b.track({ title: 'Ship', sources: [], watching: [P1], inferred: true })
    b.update(g.id, { status: 'dismissed' })
    const again = b.track({ title: 'Ship', sources: [], watching: [P1, P2], inferred: true })
    expect(again.id).toBe(g.id)
    expect(again.status).toBe('dismissed')
    expect(again.watching).toEqual([P1])
    expect(b.all()).toHaveLength(1)
  })
  it('done on a dismissed goal is refused with a sentence', () => {
    const { b } = board()
    const g = b.track({ title: 'Ship', sources: [], watching: [P1], inferred: true })
    b.update(g.id, { status: 'dismissed' })
    expect(typeof b.update(g.id, { status: 'done' })).toBe('string')
    expect(b.all()[0]?.status).toBe('dismissed')
  })
  it('caps watching at 20 subjects', () => {
    const { b } = board()
    const many = Array.from({ length: 30 }, (_, i) => ({ type: 'pipeline' as const, project: 'g/p', id: i }))
    expect(b.track({ title: 'Big', sources: [], watching: many, inferred: false }).watching).toHaveLength(20)
  })
  it('announces a change only when something changed', () => {
    const { b, onChange } = board()
    const g = b.track({ title: 'A', sources: [], watching: [P1], inferred: false })
    onChange.mockClear()
    b.watch(g.id, P1)
    b.update(g.id, { title: 'A' })
    expect(onChange).not.toHaveBeenCalled()
    b.watch(g.id, P2)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
