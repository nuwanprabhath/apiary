/** What Codex's stand-in makes of an answer it asked for: a wrong one has to be told apart, or no test would see it sent. */
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- plain JavaScript, run by the stand-in as a program
import { answerProblem as untyped } from '../../../providers/codex/rules.mjs'

const answerProblem = untyped as (asked: { method: string; params: unknown }, msg: unknown) => string | null
const access = { method: 'item/permissions/requestApproval', params: { permissions: { network: { enabled: true }, fileSystem: null } } }
const form = { method: 'mcpServer/elicitation/request', params: { requestedSchema: { properties: { name: { type: 'string' } } } } }
const question = { method: 'item/tool/requestUserInput', params: { questions: [{ id: 'db' }] } }
const command = { method: 'item/commandExecution/requestApproval', params: { availableDecisions: ['accept', 'decline'] } }

describe('an answer', () => {
  it.each([
    [access, { permissions: { network: { enabled: true } }, scope: 'session' }], [access, { permissions: {} }],
    [form, { action: 'accept', content: { name: 'a' } }], [form, { action: 'decline', content: null }],
    [question, { answers: { db: { answers: ['SQLite'] } } }], [question, { answers: {} }], [command, { decision: 'accept' }],
  ])('%o is taken with %o', (asked, result) => { expect(answerProblem(asked, { id: 1, result })).toBeNull() })

  it.each([
    [access, { permissions: { fileSystem: { write: ['/'] } } }, 'which was not asked'], [access, { permissions: {}, scope: 'always' }, 'a scope of turn or session'],
    [form, { action: 'accept', content: { other: 'a' } }, 'no field other'], [form, { action: 'accept', content: null }, 'without content'], [form, { decision: 'accept' }, 'no action'],
    [question, { answers: { other: { answers: ['x'] } } }, 'no such answer'], [question, {}, 'needs answers'], [command, { decision: 'acceptForSession' }, 'no decision'],
  ])('%o is refused with %o', (asked, result, why) => { expect(answerProblem(asked, { id: 1, result })).toContain(why) })

  it('an unknown request is answered by an error, and a known one never is', () => {
    const error = { code: -32601, message: 'Method not found' }
    expect(answerProblem({ method: 'item/hologram', params: {} }, { id: 1, error })).toBeNull()
    expect(answerProblem({ method: 'item/hologram', params: {} }, { id: 1, result: {} })).toContain('nothing Apiary can know')
    expect(answerProblem(command, { id: 1, error })).toContain('without a result')
    expect(answerProblem(command, { jsonrpc: '2.0', id: 1, result: { decision: 'accept' } })).toContain('jsonrpc')
  })
})
