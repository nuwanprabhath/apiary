import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Importance, Reach } from '@shared/domain/proactive'
import { agentTime } from '@shared/time'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import type { ProactiveControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import { toolsFor } from '../../../src/main/residents/mcp/tools'

const TOOL = toolsFor(['slack.post']).find((t) => t.name === 'slack_new_thread')

let seq = 0
function world(o: { origin: ResidentTurnOrigin; reach?: Reach; proactive?: boolean }) {
  const newThread = vi.fn(async () => { seq += 1; return `17000000${String(seq).padStart(2, '0')}.000001` })
  const logNotice = vi.fn()
  const reach = vi.fn((_i: Importance): Reach => o.reach ?? 'slack')
  const control = { reach, logNotice } as unknown as ProactiveControl
  const desk = { drive: {}, slack: { newThread } } as unknown as DeskControls
  const deps = {
    residents: { kindOf: () => 'regent', currentOrigin: () => o.origin },
    desk: () => desk,
    ...(o.proactive === false ? {} : { proactive: () => control }),
  } as unknown as ToolDeps
  // Each world is another resident, so the limiter's memory never crosses tests.
  const residentId = `r${String(seq += 1)}`
  const post = (importance: Importance) => {
    if (TOOL === undefined) throw new Error('no tool')
    return TOOL.call({ text: 'hello', importance }, { residentId, space: {} as ResidentSpace }, deps)
  }
  return { post, newThread, logNotice, reach }
}

describe('slack_new_thread', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-16T10:00:00Z')) })
  afterEach(() => { vi.useRealTimers() })

  it('posts top-level and returns the task id for slack_post', async () => {
    const w = world({ origin: 'user' })
    const r = await w.post('minor')
    expect(r.isError).toBe(false)
    expect(r.text).toMatch(/Started thread 17000000\d\d\.000001/)
    expect(w.newThread).toHaveBeenCalledWith('hello', expect.any(String))
    expect(w.logNotice).not.toHaveBeenCalled()
  })

  it('a proactive minor post below the reach policy is refused with the reason', async () => {
    const w = world({ origin: 'proactive', reach: 'inApp' })
    const r = await w.post('minor')
    expect(r.isError).toBe(true)
    expect(r.text).toContain('does not reach the owner on Slack')
    expect(w.newThread).not.toHaveBeenCalled()
  })

  it('with proactive mode off only urgent posts in a non-person turn', async () => {
    const w = world({ origin: 'note', proactive: false })
    expect((await w.post('important')).isError).toBe(true)
    expect((await w.post('urgent')).isError).toBe(false)
  })

  it('a second post within 15 minutes is refused, an urgent one is not, and each is logged', async () => {
    const w = world({ origin: 'proactive' })
    expect((await w.post('important')).isError).toBe(false)
    const held = await w.post('important')
    expect(held.isError).toBe(true)
    expect(held.text).toContain('15 minutes')
    expect(held.text).toContain(agentTime(Date.parse('2026-12-16T10:15:00Z')))
    expect((await w.post('urgent')).isError).toBe(false)
    expect(w.logNotice).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date('2026-12-16T10:10:00Z'))
    expect((await w.post('important')).isError).toBe(true)
    vi.setSystemTime(new Date('2026-12-16T10:31:00Z'))
    expect((await w.post('important')).isError).toBe(false)
  })

  it('the 13th of the day is refused, urgent too', async () => {
    const w = world({ origin: 'proactive' })
    for (let i = 0; i < 12; i += 1) {
      expect((await w.post('urgent')).isError).toBe(false)
      vi.advanceTimersByTime(60_000)
    }
    const r = await w.post('urgent')
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Daily limit')
    expect(w.newThread).toHaveBeenCalledTimes(12)
  })

  it('a failed post does not count against the limits', async () => {
    const w = world({ origin: 'proactive' })
    w.newThread.mockRejectedValueOnce(new Error('slack down'))
    expect((await w.post('important')).isError).toBe(true)
    expect((await w.post('important')).isError).toBe(false)
  })
})
