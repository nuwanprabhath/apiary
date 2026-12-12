import { describe, expect, it, vi } from 'vitest'
import type { Offer } from '@shared/domain/proactive'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ProactiveControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'

vi.mock('../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const offer = { id: 'o1', summary: 's' } as Offer

function setup() {
  const brief = vi.fn(() => Promise.resolve('Posted.'))
  const control = { list: () => [offer], brief } as unknown as ProactiveControl
  const deps = { proactive: () => control } as unknown as ToolDeps
  const tool = toolsFor(['proactive.offer']).find((t) => t.name === 'send_brief')
  const call = (a: unknown) => {
    if (tool === undefined) throw new Error('no send_brief')
    return tool.call(a, { residentId: 'regent', space: {} as ResidentSpace }, deps)
  }
  return { brief, call }
}
const base = { nightlies: ['n'], doneForYou: [], goalsAtRisk: [], offerIds: ['o1'] }

describe('send_brief', () => {
  it('sends a valid brief once with the offers looked up', async () => {
    const { brief, call } = setup()
    const r = await call(base)
    expect(r.isError).toBe(false)
    expect(brief).toHaveBeenCalledTimes(1)
    expect(brief).toHaveBeenCalledWith({ nightlies: ['n'], doneForYou: [], goalsAtRisk: [], offers: [offer] })
  })
  it('refuses long lists and long items', async () => {
    const { brief, call } = setup()
    expect((await call({ ...base, nightlies: Array(21).fill('x') })).isError).toBe(true)
    expect((await call({ ...base, doneForYou: ['x'.repeat(301)] })).isError).toBe(true)
    expect((await call({ ...base, goalsAtRisk: 'x' })).isError).toBe(true)
    expect(brief).not.toHaveBeenCalled()
  })
  it('names unknown offer ids', async () => {
    const { brief, call } = setup()
    const r = await call({ ...base, offerIds: ['o1', 'nope'] })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('nope')
    expect(brief).not.toHaveBeenCalled()
  })
})
