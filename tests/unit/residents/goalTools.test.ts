import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Goal } from '@shared/domain/proactive'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ProactiveControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'

vi.mock('../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const goal: Goal = { id: 'g1', title: 'T', status: 'confirmed', createdAt: 0, sources: [], watching: [] }
const P = { type: 'pipeline', project: 'g/p', id: 1 }
const NOW = Date.UTC(2026, 11, 14, 12)

function setup() {
  const goals = {
    track: vi.fn(() => goal),
    update: vi.fn((): Goal | string => goal),
    watch: vi.fn((): Goal | string => goal),
    all: vi.fn(() => [goal]),
  }
  const remindAt = vi.fn(() => ({ id: 'cb1', at: 0, about: '' }))
  const control = { goals, remindAt } as unknown as ProactiveControl
  const deps = { proactive: () => control } as unknown as ToolDeps
  const tools = toolsFor(['proactive.offer'])
  const call = async (name: string, args: unknown) => {
    const t = tools.find((x) => x.name === name)
    if (t === undefined) throw new Error(`no tool ${name}`)
    return t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, deps)
  }
  return { goals, remindAt, call }
}
const textOf = (r: { text: string }): string => r.text

describe('the goal tools', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  it('track_goal validates title and subjects and returns the id', async () => {
    const { call, goals } = setup()
    expect((await call('track_goal', { title: '' })).isError).toBe(true)
    expect((await call('track_goal', { title: 'x', watching: [{ type: 'nope' }] })).isError).toBe(true)
    expect(textOf(await call('track_goal', { title: 'Ship', watching: [P] }))).toContain('g1')
    expect(goals.track).toHaveBeenCalledWith(expect.objectContaining({ title: 'Ship', inferred: true, watching: [P] }))
  })
  it('update_goal lets Regent set done but never confirm', async () => {
    const { call, goals } = setup()
    expect((await call('update_goal', { id: 'g1', status: 'confirmed' })).isError).toBe(true)
    expect(goals.update).not.toHaveBeenCalled()
    await call('update_goal', { id: 'g1', status: 'done' })
    expect(goals.update).toHaveBeenCalledWith('g1', { status: 'done' })
  })
  it('watch_item adds a subject', async () => {
    const { call, goals } = setup()
    await call('watch_item', { goalId: 'g1', subject: P })
    expect(goals.watch).toHaveBeenCalledWith('g1', P)
  })
  it('remind_me_at takes a future ISO time within 7 days and returns the check-back id', async () => {
    const { call, remindAt } = setup()
    const at = new Date(NOW + 3600_000).toISOString()
    expect(textOf(await call('remind_me_at', { at, about: 'look at deploy' }))).toContain('cb1')
    expect(remindAt).toHaveBeenCalledWith(NOW + 3600_000, 'look at deploy', undefined)
    for (const bad of [new Date(NOW - 1000).toISOString(), new Date(NOW + 8 * 86400_000).toISOString(), 'soon']) {
      expect((await call('remind_me_at', { at: bad, about: 'x' })).isError).toBe(true)
    }
    expect((await call('remind_me_at', { at, about: 'x'.repeat(301) })).isError).toBe(true)
  })
})
