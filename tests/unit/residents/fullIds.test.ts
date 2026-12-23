import { describe, expect, it, vi } from 'vitest'
import { REGENT_KIND } from '@shared/domain/residents'
import { isRecord } from '@shared/guards'
import { kindOf } from '../../../src/main/residents/kinds'
import { ID_ARGS, OWN_ID, withFullIds } from '../../../src/main/residents/mcp/fullIds'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import { tool, ok, type ToolCall, type ToolDeps } from '../../../src/main/residents/mcp/toolKit'

vi.mock('../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const uuid = (start: string): string => `${start}-ff50-4456-8de6-a1554f9c7ae3`
const [SESSION, OFFER, GOAL, CHECK, ESCALATION] = ['a0c3ffac', 'b1111111', 'c2222222', 'd3333333', 'e4444444'].map(uuid) as [string, string, string, string, string]
const TWINS = [uuid('f5555555'), 'f5555555-0000-4456-8de6-a1554f9c7ae3']
const deps = {
  sessionsStarting: (start: string) => [SESSION, ...TWINS].filter((id) => id.startsWith(start)),
  proactive: () => ({ recent: () => [{ id: OFFER }], goals: { all: () => [{ id: GOAL }] }, checkBacks: () => [{ id: CHECK }], routines: () => [{ id: 'morning-brief' }, { id: '99999999' }] }),
  escalations: () => ({ list: () => [{ id: ESCALATION }] }),
} as unknown as ToolDeps
const short = (id: string): string => id.slice(0, 8)

/** Every property of a schema that names something by a string id, with the path to it. */
function idArgs(schema: unknown, at: string[] = []): { name: string; at: string[] }[] {
  if (Array.isArray(schema)) return schema.flatMap((s) => idArgs(s, at))
  if (!isRecord(schema)) return []
  const props = isRecord(schema.properties) ? Object.entries(schema.properties) : []
  return [
    ...props.flatMap(([name, p]) => {
      const stringy = isRecord(p) && (p.type === 'string' || (Array.isArray(p.type) && p.type.includes('string')))
      return [...(stringy && (/Id$/.test(name) || name === 'id' || name === 'replaces') ? [{ name, at }] : []), ...idArgs(p, [...at, name])]
    }),
    ...['items', 'oneOf', 'anyOf'].flatMap((k) => idArgs(schema[k], at)),
  ]
}

describe('ids an agent writes short', () => {
  it('are made whole wherever they stand: an argument, a choice, a subject, a tool\'s own id', () => {
    expect(withFullIds('send_to_session', { sessionId: 'a0c3ffac', offerId: short(OFFER), text: 'a0c3ffac' }, deps)).toEqual({ sessionId: SESSION, offerId: OFFER, text: 'a0c3ffac' })
    expect(withFullIds('offer', { subject: { type: 'goal', id: short(GOAL) }, choices: [{ kind: 'sendToSession', sessionId: 'A0C3FFAC-ff50' }] }, deps))
      .toEqual({ subject: { type: 'goal', id: GOAL }, choices: [{ kind: 'sendToSession', sessionId: SESSION }] })
    expect(withFullIds('answer_escalation', { id: short(ESCALATION) }, deps)).toEqual({ id: ESCALATION })
    expect(withFullIds('remind_me_at', { replaces: short(CHECK), subject: { type: 'checkBack', id: short(CHECK) } }, deps)).toEqual({ replaces: CHECK, subject: { type: 'checkBack', id: CHECK } })
    expect(withFullIds('set_routine', { id: '99999999' }, deps)).toEqual({ id: '99999999' })
  })

  it('are never guessed: one that fits two is refused with both, and one that fits none, or is too short, stays as it came', () => {
    expect(withFullIds('read_session', { sessionId: 'f5555555' }, deps)).toBe(`2 sessions start with f5555555: give the whole id (${TWINS.join(', ')}).`)
    for (const id of ['12345678', 'a0c3', 'latest', '']) expect(withFullIds('read_session', { sessionId: id }, deps)).toEqual({ sessionId: id })
    expect(withFullIds('note_put', { id: short(GOAL) }, deps)).toEqual({ id: short(GOAL) })
  })

  it('reach a tool whole, before it reads its arguments', async () => {
    const seen: unknown[] = []
    const t = tool<{ id: string }>({
      name: 'read_session', capability: 'sessions.read', description: '', inputSchema: {},
      parse: (a) => ({ id: String(a.sessionId) }), run: ({ id }) => { seen.push(id); return ok('') },
    })
    await t.call({ sessionId: 'a0c3ffac' }, {} as ToolCall, deps)
    expect((await t.call({ sessionId: 'f5555555' }, {} as ToolCall, deps)).isError).toBe(true)
    expect(seen).toEqual([SESSION])
  })

  // A new tool, or a new id in one, fails here until its id can be written short or is named below.
  it('every id any of Regent\'s tools takes can be written short, or is never long', () => {
    const never: Record<string, string> = {
      taskId: 'a Slack time stamp, copied whole', folderId: 'twelve characters', residentId: 'a name', topicId: 'a short number within one session', requestId: 'shown whole in the note that asks, and answered at once',
    }
    const open = toolsFor(kindOf(REGENT_KIND).capabilities).flatMap((t) => idArgs(t.inputSchema)
      .filter(({ name, at }) => !(name in ID_ARGS) && !(name in never) && !(name === 'id' && (at.length === 0 ? t.name in OWN_ID : at.includes('subject'))))
      .map(({ name, at }) => [t.name, ...at, name].join('.')))
    expect(open).toEqual([])
  })
})
