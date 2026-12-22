import { describe, expect, it, vi } from 'vitest'
import type { Routine } from '@shared/domain/proactive'
import type { ResidentSpace } from '../../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../../src/main/residents/mcp/tools'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import type { ProactiveControl, RoutineInput, ToolDeps } from '../../../../src/main/residents/mcp/toolKit'

vi.mock('../../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const mine: Routine = { id: 'ab12cd34', name: 'Friday wrap', enabled: true, days: [5], time: '16:30', instructions: 'Wrap up', allowsInvestigate: false }
const off: Routine = { ...mine, id: 'zz', name: 'Quiet', enabled: false, days: [1, 2], time: '09:00' }
const GOOD = { name: 'Friday wrap', days: [5], time: '16:30', instructions: 'Wrap up' }

function setup(origin: ResidentTurnOrigin = 'user') {
  const setRoutine = vi.fn((r: RoutineInput): Routine | string => ({ ...mine, ...r, id: r.id ?? 'new1', enabled: true, allowsInvestigate: false }))
  const control = { routines: () => [mine, off], setRoutine } as unknown as ProactiveControl
  const deps = {
    residents: { currentOrigin: () => origin, kindOf: () => 'regent' },
    proactive: () => control,
  } as unknown as ToolDeps
  const tools = toolsFor(['proactive.offer'])
  const call = (name: string, args: unknown) => {
    const t = tools.find((x) => x.name === name)
    if (t === undefined) throw new Error(`no tool ${name}`)
    return t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, deps)
  }
  return { call, setRoutine }
}

describe('set_routine', () => {
  it('refuses a bad shape without touching settings', async () => {
    const { call, setRoutine } = setup()
    const bad: unknown[] = [
      { ...GOOD, extra: 1 }, { ...GOOD, name: '' }, { ...GOOD, name: 'x'.repeat(81) },
      { ...GOOD, days: [] }, { ...GOOD, days: [1, 1] }, { ...GOOD, days: [7] }, { ...GOOD, days: [1.5] },
      { ...GOOD, time: '24:00' }, { ...GOOD, time: '9:00' }, { ...GOOD, time: '10:60' },
      { ...GOOD, instructions: '' }, { ...GOOD, instructions: 'x'.repeat(2001) },
      { ...GOOD, allowsInvestigate: true }, { ...GOOD, allowsInvestigate: false },
      { ...GOOD, statusCommands: [{ name: 'x', command: 'x' }] },
    ]
    for (const a of bad) expect((await call('set_routine', a)).isError).toBe(true)
    expect(setRoutine).not.toHaveBeenCalled()
  })

  it('saves and answers with the id, name, days and time', async () => {
    const { call, setRoutine } = setup()
    const r = await call('set_routine', GOOD)
    expect(r.isError).toBe(false)
    expect(r.text).toMatch(/^Routine new1 saved: Friday wrap, .+ at 16:30\.$/)
    expect(setRoutine).toHaveBeenCalledWith(GOOD)
  })

  it.each(['note', 'cycle', 'own', 'proactive'] as const)('is refused in a %s turn', async (origin) => {
    const { call, setRoutine } = setup(origin)
    const r = await call('set_routine', GOOD)
    expect(r).toMatchObject({ isError: true, text: 'A routine is made only when the person asks for it.' })
    expect(setRoutine).not.toHaveBeenCalled()
  })

  it.each(['user', 'slack'] as const)('is accepted in a %s turn', async (origin) => {
    const { call, setRoutine } = setup(origin)
    expect((await call('set_routine', GOOD)).isError).toBe(false)
    expect(setRoutine).toHaveBeenCalledTimes(1)
  })

  it('passes a control refusal on as an error', async () => {
    const { call, setRoutine } = setup()
    setRoutine.mockReturnValueOnce('at most 30 routines')
    expect(await call('set_routine', GOOD)).toMatchObject({ isError: true, text: 'at most 30 routines' })
  })
})

describe('list_routines', () => {
  it('answers one line per routine', async () => {
    const { call } = setup()
    const lines = (await call('list_routines', {})).text.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^ab12cd34 · Friday wrap · enabled · .*Fri.* 16:30$/)
    expect(lines[1]).toMatch(/^zz · Quiet · off · .* 09:00$/)
  })
})
