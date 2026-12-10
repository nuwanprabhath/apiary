import { describe, it, expect } from 'vitest'
import { emptyChatState, isChatElicitationAnswer, type ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { chatActivity } from '@shared/activity'
import { elicitationReply, elicitationRequestOf, reduce, type Line } from '../../src/main/chat/protocol'

/** The elicitation line claude 2.1.341 wrote in stream-json mode, recorded in the playbooks spike. */
const RECORDED: Line = {
  type: 'control_request',
  request_id: '3b76b572-34fb-419e-8d42-a118708309c6',
  request: {
    subtype: 'elicitation',
    mcp_server_name: 'apiary',
    message: 'Playbook "After human reviewers": which runner should e2e run on?',
    mode: 'form',
    requested_schema: { type: 'object', properties: { runner: { type: 'string', default: 'nuwan-runner' } }, required: ['runner'] },
    property_order: ['runner'],
  },
}

const busy = (): ChatState => ({ ...emptyChatState(asSessionId('11111111-2222-3333-4444-555555555555')), status: 'busy' })

const withRequest = (request: Record<string, unknown>): Line => ({ type: 'control_request', request_id: 'e1', request: { subtype: 'elicitation', mode: 'form', ...request } })

describe('elicitationRequestOf', () => {
  it('reads the recorded 2.1.341 line: server, message, and one text field with its default', () => {
    expect(elicitationRequestOf(RECORDED)).toEqual({
      requestId: '3b76b572-34fb-419e-8d42-a118708309c6',
      serverName: 'apiary',
      message: 'Playbook "After human reviewers": which runner should e2e run on?',
      fields: [{ name: 'runner', title: 'runner', default: 'nuwan-runner' }],
    })
  })

  it('orders the fields by property_order, then the rest in the schema\'s own order', () => {
    const form = elicitationRequestOf(withRequest({
      mcp_server_name: 's', message: 'm',
      requested_schema: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' }, c: { type: 'string' }, d: { type: 'string' } } },
      property_order: ['c', 'a', 'missing'],
    }))
    expect(form?.fields.map((f) => f.name)).toEqual(['c', 'a', 'b', 'd'])
  })

  it('labels a field by its title, starts it empty without a default, and carries a non-string property as text', () => {
    const form = elicitationRequestOf(withRequest({
      mcp_server_name: 's', message: 'm',
      requested_schema: { type: 'object', properties: { branch: { type: 'string', title: 'Branch name' }, retries: { type: 'integer', default: 3 } } },
    }))
    expect(form?.fields).toEqual([
      { name: 'branch', title: 'Branch name', default: '' },
      { name: 'retries', title: 'retries', default: '3' },
    ])
  })

  it('is null for a permission prompt, a URL-mode elicitation, or a line that is not a control request', () => {
    expect(elicitationRequestOf({ type: 'control_request', request_id: 'p', request: { subtype: 'can_use_tool', tool_name: 'Bash' } })).toBeNull()
    expect(elicitationRequestOf(withRequest({ mode: 'url', url: 'https://example.com', mcp_server_name: 's', message: 'm' }))).toBeNull()
    expect(elicitationRequestOf({ type: 'result' })).toBeNull()
  })
})

describe('elicitationReply', () => {
  it('accepts with the content, in the shape claude reads', () => {
    expect(elicitationReply('r1', 'accept', { runner: 'x' })).toEqual({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'r1', response: { action: 'accept', content: { runner: 'x' } } },
    })
  })

  it('declines with no content', () => {
    expect(elicitationReply('r1', 'decline')).toEqual({
      type: 'control_response', response: { subtype: 'success', request_id: 'r1', response: { action: 'decline' } },
    })
  })
})

describe('reduce: elicitations', () => {
  it('a form request waits in the state once, however often it is repeated', () => {
    const once = reduce(busy(), RECORDED)
    expect(once.elicitations.map((e) => e.requestId)).toEqual(['3b76b572-34fb-419e-8d42-a118708309c6'])
    expect(reduce(once, RECORDED).elicitations).toHaveLength(1)
    expect(once.permissions).toEqual([])
  })

  it('a control_cancel_request for its id removes it, and leaves another form', () => {
    const two = reduce(reduce(busy(), RECORDED), withRequest({ mcp_server_name: 's', message: 'm', requested_schema: { properties: {} } }))
    const left = reduce(two, { type: 'control_cancel_request', request_id: '3b76b572-34fb-419e-8d42-a118708309c6' })
    expect(left.elicitations.map((e) => e.requestId)).toEqual(['e1'])
  })

  it('a session with a form waiting is waiting on the person, not running', () => {
    expect(chatActivity(reduce(busy(), RECORDED))).toBe('waiting')
  })

  it('the end of a turn leaves no form waiting', () => {
    expect(reduce(reduce(busy(), RECORDED), { type: 'result', subtype: 'success' }).elicitations).toEqual([])
  })
})

describe('isChatElicitationAnswer', () => {
  it('takes an accept with text values or a decline, and refuses anything else', () => {
    expect(isChatElicitationAnswer({ action: 'accept', content: { runner: 'x' } })).toBe(true)
    expect(isChatElicitationAnswer({ action: 'decline' })).toBe(true)
    expect(isChatElicitationAnswer({ action: 'accept', content: { runner: 3 } })).toBe(false)
    expect(isChatElicitationAnswer({ action: 'accept' })).toBe(false)
    expect(isChatElicitationAnswer({ action: 'maybe' })).toBe(false)
  })
})
