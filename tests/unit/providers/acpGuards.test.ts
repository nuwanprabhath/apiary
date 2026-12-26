import { describe, expect, it } from 'vitest'
import { readMessage } from '../../../src/main/providers/acp/acpGuards'

const read = (value: unknown) => readMessage(typeof value === 'string' ? value : JSON.stringify(value))

describe('readMessage', () => {
  it('tells requests, notifications and answers apart, keeping the id as it came', () => {
    expect(read({ jsonrpc: '2.0', id: 'a', method: 'm', params: { x: 1 } })).toEqual({ kind: 'request', id: 'a', method: 'm', params: { x: 1 } })
    expect(read({ jsonrpc: '2.0', method: 'm' })).toEqual({ kind: 'notification', method: 'm', params: undefined })
    expect(read({ jsonrpc: '2.0', id: 1, result: null })).toEqual({ kind: 'result', id: 1, result: null })
    expect(read({ jsonrpc: '2.0', id: 1, error: { code: -32002, message: 'gone', data: 'x' } }))
      .toEqual({ kind: 'error', id: 1, code: -32002, message: 'gone', data: 'x' })
  })

  it.each([
    ['not-json', '{nope'],
    ['not-object', '[1]'],
    ['bad-version', { id: 1, result: {} }],
    ['bad-id', { jsonrpc: '2.0', id: { a: 1 }, method: 'm' }],
    ['bad-method', { jsonrpc: '2.0', method: 7 }],
    ['bad-error', { jsonrpc: '2.0', id: 1, error: 'no' }],
    ['bad-shape', { jsonrpc: '2.0', id: 1 }],
    ['bad-shape', { jsonrpc: '2.0', result: 1 }],
  ])('refuses %s', (reason, value) => {
    expect(read(value)).toEqual({ kind: 'bad', reason })
  })
})
