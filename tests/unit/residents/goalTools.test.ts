import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckBack, Goal, NewOfferInput } from '@shared/domain/proactive'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { GoalControl, ProactiveControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'

vi.mock('../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const goal: Goal = { id: 'g1', title: 'T', status: 'confirmed', createdAt: 0, sources: [], watching: [] }
const check: CheckBack = { id: 'cb1', at: 0, about: '' }
const P = { type: 'pipeline', project: 'g/p', id: 1 }
const NOW = Date.UTC(2026, 11, 14, 12)

function setup() {
  const goals = {
    track: vi.fn((): Goal => goal),
    update: vi.fn((): Goal | string => goal),
    watch: vi.fn((): Goal | string => goal),
    all: vi.fn((): Goal[] => [goal]),
  } satisfies GoalControl
  const remindAt = vi.fn((): CheckBack => check)
  let waiting: CheckBack[] = [check]
  const wait = (more: CheckBack[]): void => { waiting = [check, ...more] }
  const control = {
    gate: () => ({ ok: true, offerId: null }),
    guard: () => Promise.resolve({ ok: true as const, release: () => {}, slotId: 'slot' }),
    investigate: () => Promise.reject(new Error('unexpected investigation')),
    offer: (i: NewOfferInput): never => { throw new Error(`unexpected offer ${i.summary}`) },
    report: () => '',
    list: () => [],
    recent: () => [],
    ciCard: () => Promise.resolve(null),
    gitlabRead: () => Promise.resolve(''),
    statusCommand: () => Promise.reject(new Error('unexpected status command')),
    goals,
    remindAt,
    checkBacks: () => waiting,
    dropCheckBack: vi.fn((id: string) => { const before = waiting.length; waiting = waiting.filter((c) => c.id !== id); return waiting.length < before }),
    brief: () => Promise.resolve(''),
    routines: () => [],
    setRoutine: () => 'unexpected',
    reach: () => 'none' as const,
    logNotice: () => {},
  } satisfies ProactiveControl
  const deps: ToolDeps = {
    knowledge: null, session: () => null, openSession: () => {}, openTabs: () => [], focusedWindow: () => null,
    residents: { statusText: () => '', setAttention: () => {}, setActivity: () => {}, names: () => [], ask: () => ({ id: 'r', name: 'r' }), check: () => ({ id: 'r', name: 'r' }), kindOf: () => 'regent', currentOrigin: () => 'user' },
    proactive: () => control,
  }
  const tools = toolsFor(['proactive.offer'])
  const call = async (name: string, args: unknown) => {
    const t = tools.find((x) => x.name === name)
    if (t === undefined) throw new Error(`no tool ${name}`)
    const space: Pick<ResidentSpace, never> = {}
    return t.call(args, { residentId: 'regent', space: space as ResidentSpace }, deps)
  }
  return { goals, remindAt, call, wait, waiting: () => waiting }
}

describe('the goal tools', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  it('track_goal validates title and subjects and returns the id', async () => {
    const { call, goals } = setup()
    expect((await call('track_goal', { title: '' })).isError).toBe(true)
    expect((await call('track_goal', { title: 'x', watching: [{ type: 'nope' }] })).isError).toBe(true)
    expect((await call('track_goal', { title: 'Ship', watching: [P] })).text).toContain('g1')
    expect(goals.track).toHaveBeenCalledWith(expect.objectContaining({ title: 'Ship', inferred: true, watching: [P] }))
  })
  it('track_goal caps watching at 20, bounds the deadline to a year and refuses unknown keys', async () => {
    const { call, goals } = setup()
    const many = Array.from({ length: 21 }, (_, i) => ({ type: 'pipeline', project: 'g/p', id: i + 1 }))
    expect((await call('track_goal', { title: 'x', watching: many })).isError).toBe(true)
    expect((await call('track_goal', { title: 'x', deadline: new Date(NOW + 400 * 86_400_000).toISOString() })).isError).toBe(true)
    expect((await call('track_goal', { title: 'x', status: 'confirmed' })).isError).toBe(true)
    expect(goals.track).not.toHaveBeenCalled()
  })
  it('update_goal lets Regent set done but never confirm, and refuses unknown keys', async () => {
    const { call, goals } = setup()
    expect((await call('update_goal', { id: 'g1', status: 'confirmed' })).isError).toBe(true)
    expect((await call('update_goal', { id: 'g1', extra: 1 })).isError).toBe(true)
    expect(goals.update).not.toHaveBeenCalled()
    await call('update_goal', { id: 'g1', status: 'done' })
    expect(goals.update).toHaveBeenCalledWith('g1', { status: 'done' })
  })
  it('update_goal reports the board refusing a dismissed goal', async () => {
    const { call, goals } = setup()
    goals.update.mockReturnValueOnce('Goal g1 was dismissed.')
    const r = await call('update_goal', { id: 'g1', status: 'done' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('dismissed')
  })
  it('watch_item adds a subject and refuses unknown keys', async () => {
    const { call, goals } = setup()
    await call('watch_item', { goalId: 'g1', subject: P })
    expect(goals.watch).toHaveBeenCalledWith('g1', P)
    expect((await call('watch_item', { goalId: 'g1', subject: P, x: 1 })).isError).toBe(true)
  })
  it('remind_me_at takes a future ISO time within 7 days and returns the check-back id', async () => {
    const { call, remindAt } = setup()
    const at = new Date(NOW + 3600_000).toISOString()
    expect((await call('remind_me_at', { at, about: 'look at deploy' })).text).toContain('cb1')
    expect(remindAt).toHaveBeenCalledWith(NOW + 3600_000, 'look at deploy', undefined)
    for (const bad of [new Date(NOW - 1000).toISOString(), new Date(NOW + 8 * 86400_000).toISOString(), 'soon']) {
      expect((await call('remind_me_at', { at: bad, about: 'x' })).isError).toBe(true)
    }
    expect((await call('remind_me_at', { at, about: 'x'.repeat(1001) })).isError).toBe(true)
    expect((await call('remind_me_at', { at, about: 'x'.repeat(1000) })).isError).toBe(false)
    expect((await call('remind_me_at', { at, text: 'the same as about' })).isError).toBe(false)
    expect((await call('remind_me_at', { at, about: 'x', extra: 1 })).isError).toBe(true)
  })

  it('remind_me_at lists the other check-backs still waiting, and replaces drops the one named', async () => {
    const { call, wait, waiting } = setup()
    const at = new Date(NOW + 3600_000).toISOString()
    expect((await call('remind_me_at', { at, about: 'look at deploy' })).text).toBe('Check-back cb1 set.')
    wait([{ id: 'old1', at: NOW + 1800_000, about: '#3332 watch: check\nsession 09ef' }])
    const listed = (await call('remind_me_at', { at, about: 'look at deploy' })).text
    expect(listed).toContain('Also waiting (1)')
    expect(listed).toContain('- old1 at ')
    expect(listed).toContain('#3332 watch: check session 09ef')
    expect((await call('remind_me_at', { at, about: 'again', replaces: 'old1' })).text).toBe('Check-back cb1 set.')
    expect(waiting().map((c) => c.id)).toEqual(['cb1'])
  })

  it('remind_me_at still sets the check-back when replaces names one no longer waiting, such as the one that woke this turn', async () => {
    const { call, wait, waiting, remindAt } = setup()
    const at = new Date(NOW + 3600_000).toISOString()
    wait([{ id: 'other', at: NOW + 1800_000, about: 'something else' }])
    const fired = await call('remind_me_at', { at, about: 'again', replaces: 'woke-me' })
    expect(fired.isError).toBeFalsy()
    expect(remindAt).toHaveBeenCalledTimes(1)
    expect(fired.text).toContain('Check-back cb1 set.')
    expect(fired.text).toContain('woke-me was not waiting (it had already fired, or the id is wrong), so nothing was dropped.')
    expect(fired.text).toContain('- other at ')
    expect(waiting().map((c) => c.id).sort()).toEqual(['cb1', 'other'])
  })
})
