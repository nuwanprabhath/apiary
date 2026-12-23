import { describe, expect, it, vi } from 'vitest'
import { WHOLE_ANSWER, type AnswerPart } from '@shared/answerPart'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import { builtinKindIds, kindOf } from '../../../../src/main/residents/kinds'
import type { ResidentSpace } from '../../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../../src/main/residents/mcp/tools'
import type { ProactiveControl, ToolDeps } from '../../../../src/main/residents/mcp/toolKit'

vi.mock('../../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const NAME = 'run_status_command'

function setup(origin: ResidentTurnOrigin = 'proactive', off = false) {
  const statusCommand = vi.fn(async (name: string | null, _part?: AnswerPart, _origin?: string) => ({ text: name === null ? 'the list' : `ran ${name}`, isError: false }))
  const control = { statusCommand } as unknown as ProactiveControl
  const deps = { residents: { currentOrigin: () => origin, kindOf: () => 'regent' }, proactive: () => (off ? null : control) } as unknown as ToolDeps
  const found = toolsFor(['proactive.offer']).find((t) => t.name === NAME)
  if (found === undefined) throw new Error(`no tool ${NAME}`)
  return { statusCommand, found, call: (args: unknown) => found.call(args, { residentId: 'regent', space: {} as ResidentSpace }, deps) }
}

describe('run_status_command', () => {
  it('asks for the list with no name, and passes a name on with what started the turn', async () => {
    const { call, statusCommand } = setup('proactive')
    expect((await call({})).text).toBe('the list')
    expect((await call({ name: 'disk' })).text).toBe('ran disk')
    expect(statusCommand.mock.calls).toEqual([[null, WHOLE_ANSWER, 'proactive'], ['disk', WHOLE_ANSWER, 'proactive']])
  })

  it.each([
    [{ name: 'disk', args: ['-rf', '/'] }], [{ name: 'disk', command: 'rm x' }], [{ command: 'df' }], [{ name: 'disk', env: {} }],
    [{ name: '' }], [{ name: 7 }], [{ name: ['disk'] }], [{ name: null }],
  ])('refuses %j and runs nothing', async (args) => {
    const { call, statusCommand } = setup()
    expect((await call(args)).isError).toBe(true)
    expect(statusCommand).not.toHaveBeenCalled()
  })

  it('hands on the part of the output asked for, and says what is wrong with one it cannot read as gitlab_read does', async () => {
    const { call, statusCommand } = setup()
    await call({ name: 'disk', fromLine: 4, search: 'needs', fields: ['needs_owner'], maxChars: 7000 })
    expect(statusCommand.mock.calls).toEqual([['disk', { fromLine: 4, search: 'needs', fields: ['needs_owner'], maxChars: 7000 }, 'proactive']])
    const gitlab = toolsFor(['gitlab.read']).find((t) => t.name === 'gitlab_read')
    const deps = { residents: { currentOrigin: () => 'user', kindOf: () => 'regent' }, proactive: () => null } as unknown as ToolDeps
    for (const bad of [{ fromLine: 0 }, { search: ' ' }, { fields: 'name' }, { fields: ['user.name'] }, { fields: [] }, { maxChars: 20 }]) {
      const said = await call({ name: 'disk', ...bad })
      expect(said).toMatchObject({ isError: true })
      expect(said).toEqual(await gitlab?.call({ path: '/projects/a%2Fb/jobs/1', ...bad }, { residentId: 'regent', space: {} as ResidentSpace }, deps))
    }
    expect((await call({ fields: ['x'] })).text).toContain('give its name too')
    expect(statusCommand).toHaveBeenCalledTimes(1)
  })

  it('its schema has the name and what reads part of the output, nothing that reaches the command', () => {
    const { found } = setup()
    expect(found.inputSchema).toMatchObject({ properties: { name: { type: 'string' } }, additionalProperties: false })
    expect(Object.keys(found.inputSchema.properties as object)).toEqual(['name', 'fromLine', 'search', 'fields', 'maxChars'])
  })

  it('says the mode is off when it is', async () => {
    const { call, statusCommand } = setup('proactive', true)
    const r = await call({ name: 'disk' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('off')
    expect(statusCommand).not.toHaveBeenCalled()
  })

  it('only Regent has it', () => {
    const having = [...builtinKindIds()].filter((id) => toolsFor(kindOf(id as Parameters<typeof kindOf>[0]).capabilities).some((t) => t.name === NAME))
    expect(having).toEqual(['regent'])
  })
})
