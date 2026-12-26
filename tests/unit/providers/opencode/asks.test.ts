/** What OpenCode asks of the person: permissions and forms. */
import { describe, expect, it } from 'vitest'
import type { ChatDecision } from '@shared/domain/chat'
import type { AcpAsk } from '../../../../src/main/providers/acp/dialect'
import { KEPT_FOR_PROJECT_TEXT, openCodePermission, REJECT_STOPS_TEXT } from '../../../../src/main/providers/opencode/permission'
import { openCodeQuestion } from '../../../../src/main/providers/opencode/questions'

const ONCE = { optionId: 'once', kind: 'allow_once', name: 'Allow once' }
const ALWAYS = { optionId: 'always', kind: 'allow_always', name: 'Always allow' }
const REJECT = { optionId: 'reject', kind: 'reject_once', name: 'Reject' }
const CALL = { toolCallId: 'call_1', name: 'shell', title: 'npm ci', kind: 'execute', status: 'pending', locations: [], rawInput: { command: 'npm ci' } }
const ALLOW: ChatDecision = { behavior: 'allow' }
const FOR_GOOD: ChatDecision = { behavior: 'allow', always: true }
const DENY: ChatDecision = { behavior: 'deny' }
const choose = (optionId: string): ChatDecision => ({ behavior: 'choose', optionId })

function permission(options: unknown, toolCall: unknown = CALL): Extract<AcpAsk, { kind: 'permission' }> {
  const ask = openCodePermission({ sessionId: 'ses_1', toolCall, options })
  if (ask.kind !== 'permission') throw new Error(ask.kind)
  return ask
}
const picked = (optionId: string) => ({ result: { outcome: { outcome: 'selected', optionId } } })
const PROBLEM = { problem: expect.any(String) as string }

describe('a permission request', () => {
  it('shows the call with OpenCode\'s own choices, and sends back the one that was chosen', () => {
    const asked = permission([ONCE, ALWAYS, REJECT])
    expect(asked.request).toEqual({
      toolName: 'Bash', description: '', input: { command: 'npm ci' }, canAlwaysAllow: true, terms: [KEPT_FOR_PROJECT_TEXT, REJECT_STOPS_TEXT],
      options: [{ id: 'once', kind: 'allow-once', label: 'Allow once' }, { id: 'always', kind: 'allow-always', label: 'Always allow in this project' }, { id: 'reject', kind: 'reject-once', label: 'Reject and stop' }],
    })
    expect(['once', 'always', 'reject'].map((id) => asked.reply(choose(id)))).toEqual(['once', 'always', 'reject'].map(picked))
    expect(permission([ONCE, REJECT]).request.terms).toEqual([REJECT_STOPS_TEXT])
  })

  it('takes nothing that was not offered, or that two of them could be', () => {
    expect(permission([ONCE, REJECT]).reply(choose('always'))).toEqual(PROBLEM)
    expect(permission([ONCE, { ...ALWAYS, optionId: 'once' }]).reply(choose('once'))).toEqual(PROBLEM)
  })

  it('a plain answer stands for the one choice it means, and never for more', () => {
    expect([ALLOW, FOR_GOOD, DENY].map(permission([ONCE, ALWAYS, REJECT]).reply)).toEqual(['once', 'always', 'reject'].map(picked))
    expect(permission([ONCE, REJECT]).reply(FOR_GOOD)).toEqual(PROBLEM)
    expect(permission([ALWAYS, REJECT]).reply(ALLOW)).toEqual(PROBLEM)
    const two = permission([ONCE, { ...ONCE, optionId: 'wider' }, ALWAYS, { ...ALWAYS, optionId: 'everywhere' }])
    expect([two.request.canAlwaysAllow, two.reply(ALLOW), two.reply(FOR_GOOD)]).toEqual([false, PROBLEM, PROBLEM])
  })

  it('can always be refused', () => {
    for (const options of [[ONCE], [], null, 'x', [REJECT, { ...REJECT, optionId: 'other' }]]) expect(permission(options).reply(DENY)).toEqual({ result: { outcome: { outcome: 'cancelled' } } })
  })

  it('a choice of a kind nobody knows is in OpenCode\'s words, and only the person can take it', () => {
    const asked = permission([{ optionId: 'x', kind: 'allow_forever', name: 'Allow forever' }, REJECT])
    expect(asked.request.options?.[0]).toEqual({ id: 'x', kind: 'unknown', label: 'Allow forever' })
    expect([asked.reply(ALLOW), asked.reply(choose('x'))]).toEqual([PROBLEM, picked('x')])
  })

  it('shows the change to a file, and that a subagent asks, which it may do after the turn', () => {
    const child = { 'opencode/child-session': { id: 'ses_child', parentID: 'ses_1', depth: 1, title: 'Look around' } }
    const asked = permission([ONCE, REJECT], { ...CALL, name: 'edit', title: 'a.ts', content: [{ type: 'diff', path: '/p/a.ts', oldText: 'a', newText: 'b' }], _meta: child })
    expect(asked.request).toMatchObject({ toolName: 'Edit', description: 'Asked by a subagent (Look around). a.ts', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } })
    expect([asked.background, permission([ONCE]).background]).toEqual([true, false])
  })

  it.each([null, {}, { toolCall: 'x', options: [ONCE] }, { toolCall: {}, options: [ONCE] }])('%o, which does not say for what, is refused with a word', (params) => {
    expect(openCodePermission(params)).toEqual({ kind: 'refused', note: expect.stringContaining('without saying for what') as string, result: { outcome: { outcome: 'cancelled' } } })
  })
})

const form = (properties: unknown, more = {}) => openCodeQuestion({ mode: 'form', sessionId: 'ses_123', toolCallId: 'call_1', message: 'Which package manager?', requestedSchema: { type: 'object', properties, ...more } })
const oneOf = (...titles: string[]) => titles.map((title) => ({ const: title.toLowerCase(), title }))
function answered(question: AcpAsk, given: Record<string, string>) {
  if (question.kind === 'form') return question.reply({ action: 'accept', content: given })
  if (question.kind === 'refused') throw new Error(question.note)
  return question.reply({ behavior: 'allow', answers: given })
}
const content = (value: unknown) => ({ result: { action: 'accept', content: value } })

describe('a form', () => {
  const PM = { pm: { type: 'string', oneOf: oneOf('Bun', 'npm') } }

  it('with choices is a question card, asked in the words of the form', () => {
    const question = form(PM, { required: ['pm'] })
    expect(question).toMatchObject({ kind: 'question', request: { toolName: 'AskUserQuestion', description: '', input: { questions: [{ question: 'Which package manager?', multiSelect: false, options: [{ label: 'Bun' }, { label: 'npm' }] }] } } })
    expect(answered(question, { 'Which package manager?': 'Bun' })).toEqual(content({ pm: 'bun' }))
    expect(question.kind === 'question' && question.reply(DENY)).toEqual({ result: { action: 'decline' } })
  })

  it('takes an answer of their own only where OpenCode takes one', () => {
    const typed = { 'Which package manager?': 'pnpm' }
    expect(answered(form(PM), typed)).toEqual({ problem: expect.stringContaining('Choose one') as string })
    expect(answered(form({ ...PM, pm_custom: { type: 'string' } }), typed)).toEqual(content({ pm_custom: 'pnpm' }))
  })

  it('takes several where several may be picked, also with commas in them', () => {
    const many = form({ on: { type: 'array', items: { anyOf: oneOf('Mac', 'Linux, all', 'Windows') } }, on_custom: { type: 'string' } })
    const pick = (answer: string) => answered(many, { 'Which package manager?': answer })
    expect(pick('Mac, Linux, all')).toEqual(content({ on: ['mac', 'linux, all'] }))
    expect(pick('BSD')).toEqual(content({ on_custom: 'BSD' }))
    expect(pick('Mac, BSD')).toEqual({ problem: expect.stringContaining('not both') as string })
  })

  it('with several questions keeps them apart, also when they read the same', () => {
    const same = { type: 'string', title: 'Which?', oneOf: oneOf('A', 'B') }
    const question = form({ a: same, b: same, sure: { type: 'boolean', title: 'Sure?' } })
    expect(question).toMatchObject({ kind: 'question', request: { description: 'Which package manager?' } })
    expect(answered(question, { 'Which?': 'A', 'Which? (2)': 'B', 'Sure?': 'No' })).toEqual(content({ a: 'a', b: 'b', sure: false }))
  })

  it('with text and numbers is a form, each value of the kind that was asked for', () => {
    const asked = form({ name: { type: 'string', title: 'Name', default: 'app' }, port: { type: 'integer', title: 'Port' }, ratio: { type: 'number' }, tls: { type: 'boolean', title: 'TLS' }, pm: { type: 'string', title: 'With', oneOf: oneOf('Bun', 'npm') } }, { required: ['port'] })
    expect(asked).toMatchObject({ kind: 'form', form: { serverName: 'OpenCode', message: 'Which package manager?', fields: [
      { name: 'name', title: 'Name', default: 'app' }, { name: 'port', title: 'Port (a whole number)' }, { name: 'ratio', title: 'ratio (a number)' }, { name: 'tls', title: 'TLS (yes or no)' }, { name: 'pm', title: 'With (Bun, npm)' },
    ] } })
    expect(answered(asked, { port: '80', ratio: '0.5', tls: 'yes', pm: 'Bun' })).toEqual(content({ name: 'app', port: 80, ratio: 0.5, tls: true, pm: 'bun' }))
    expect(answered(asked, { name: '', port: '80', ratio: ' ' })).toEqual(content({ port: 80 }))
    const wrong: Record<string, string>[] = [{}, { port: 'x' }, { port: '1.5' }, { port: '1', tls: 'maybe' }, { port: '1', pm: 'yarn' }]
    for (const given of wrong) expect(answered(asked, given)).toHaveProperty('problem')
    expect(asked.kind === 'form' && asked.reply({ action: 'decline' })).toEqual({ result: { action: 'decline' } })
  })

  it.each<[string, unknown]>([
    ['nothing in it', {}], ['a kind nobody knows', { a: { type: 'string' }, b: { type: 'object' } }], ['choices without values', { a: { type: 'string', oneOf: [{ title: 'A' }] } }],
    ['no list of choices', { a: { type: 'array', items: {} } }], ['more to pick from than a card holds', { a: { type: 'array', items: { anyOf: oneOf('1', '2', '3', '4', '5') } } }], ['a field that is no schema', { a: 'x' }], ['no fields at all', null],
  ])('with %s is declined with the question in the chat', (_what, properties) => {
    expect(form(properties)).toMatchObject({ kind: 'refused', result: { action: 'decline' }, note: expect.stringContaining('Which package manager?') as string })
  })

  it.each([null, {}, { mode: 'url', message: 'Open this', url: 'https://a.b' }])('%o is declined', (params) => { expect(openCodeQuestion(params).kind).toBe('refused') })
})
