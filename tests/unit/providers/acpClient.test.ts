import { describe, expect, it, vi } from 'vitest'
import { AcpClient, type AcpClientDeps } from '../../../src/main/providers/acp/acpClient'
import type { LineTransport } from '../../../src/main/providers/program/agentProgram'
import { AcpError } from '../../../src/main/providers/acp/acpTypes'

function setUp(deps: Partial<Omit<AcpClientDeps, 'transport'>> = {}) {
  const sent: unknown[] = []
  let line: (text: string) => void = () => {}
  let closed: (reason: Error) => void = () => {}
  const transport: LineTransport = {
    send: (text) => { sent.push(JSON.parse(text)) },
    onLine: (listener) => { line = listener },
    onClose: (listener) => { closed = listener },
  }
  const dropped: string[] = []
  const client = new AcpClient({ transport, onDropped: (kind) => { dropped.push(kind) }, ...deps })
  return {
    client, sent, dropped,
    hear: (message: unknown) => { line(typeof message === 'string' ? message : JSON.stringify(message)) },
    end: (reason = 'gone') => { closed(new Error(reason)) },
  }
}

describe('AcpClient', () => {
  it('sends numbered requests and settles each by its answer', async () => {
    const { client, sent, hear } = setUp()
    const first = client.request('initialize', { protocolVersion: 1 })
    const second = client.request('session/list')
    expect(sent).toEqual([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } },
      { jsonrpc: '2.0', id: 2, method: 'session/list' },
    ])
    hear({ jsonrpc: '2.0', id: 2, error: { code: -32002, message: 'no such session' } })
    hear({ jsonrpc: '2.0', id: 1, result: { ok: true } })
    await expect(second).rejects.toMatchObject({ code: -32002, message: 'no such session' })
    await expect(first).resolves.toEqual({ ok: true })
  })

  it('keeps what the agent says beside an error', async () => {
    const { client, hear } = setUp()
    const asked = client.request('session/prompt')
    hear({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Rate limit exceeded', data: { retryAfterMs: 60_000 } } })
    await expect(asked).rejects.toMatchObject({ code: -32603, data: { retryAfterMs: 60_000 } })
  })

  it("an agent's id 1 is not our id 1", async () => {
    const onRequest = vi.fn(() => Promise.resolve({ outcome: 'allow' }))
    const { client, sent, dropped, hear } = setUp({ onRequest })
    let settled = false
    const ours = client.request('session/prompt').finally(() => { settled = true })
    hear({ jsonrpc: '2.0', id: 1, method: 'session/request_permission', params: {} })
    hear({ jsonrpc: '2.0', id: '1', result: {} })
    await vi.waitFor(() => { expect(sent).toHaveLength(2) })
    expect(sent[1]).toEqual({ jsonrpc: '2.0', id: 1, result: { outcome: 'allow' } })
    expect(dropped).toEqual(['unknown-id'])
    expect(settled).toBe(false)
    hear({ jsonrpc: '2.0', id: 1, result: 'done' })
    await expect(ours).resolves.toBe('done')
  })

  it('answers a string id with the same string id', async () => {
    const { sent, hear } = setUp({ onRequest: () => Promise.resolve(null) })
    hear({ jsonrpc: '2.0', id: 'req-7', method: 'elicitation/create', params: {} })
    await vi.waitFor(() => { expect(sent).toEqual([{ jsonrpc: '2.0', id: 'req-7', result: null }]) })
  })

  it.each(['fs/read_text_file', 'fs/write_text_file', 'terminal/create'])('answers %s "method not found" without asking anyone', (method) => {
    const onRequest = vi.fn(() => Promise.resolve({}))
    const { sent, hear } = setUp({ onRequest })
    hear({ jsonrpc: '2.0', id: 'f', method, params: { path: '/x' } })
    expect(sent).toEqual([{ jsonrpc: '2.0', id: 'f', error: { code: -32601, message: 'Method not found' } }])
    expect(onRequest).not.toHaveBeenCalled()
  })

  it('answers with an error when nobody handles a request, or its handler fails', async () => {
    const lone = setUp()
    lone.hear({ jsonrpc: '2.0', id: 'a', method: 'x/y' })
    expect(lone.sent).toEqual([{ jsonrpc: '2.0', id: 'a', error: { code: -32601, message: 'Method not found' } }])
    const failing = setUp({ onRequest: (method) => Promise.reject(method === 'refuse' ? new AcpError(-32602, 'Bad form') : new Error('private detail')) })
    failing.hear({ jsonrpc: '2.0', id: 'b', method: 'refuse' })
    failing.hear({ jsonrpc: '2.0', id: 'c', method: 'break' })
    await vi.waitFor(() => { expect(failing.sent).toHaveLength(2) })
    expect(failing.sent).toEqual([
      { jsonrpc: '2.0', id: 'b', error: { code: -32602, message: 'Bad form' } },
      { jsonrpc: '2.0', id: 'c', error: { code: -32603, message: 'Internal error' } },
    ])
  })

  it('passes notifications on, and sends its own without an id', () => {
    const onNotification = vi.fn()
    const { client, sent, hear } = setUp({ onNotification })
    hear({ jsonrpc: '2.0', method: 'session/update', params: { a: 1 } })
    client.notify('session/cancel', { sessionId: 's' })
    expect(onNotification).toHaveBeenCalledWith('session/update', { a: 1 })
    expect(sent).toEqual([{ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's' } }])
  })

  it('drops a bad line, saying only what kind of bad it was', () => {
    const { dropped, hear } = setUp()
    hear('SECRET not json')
    hear({ jsonrpc: '2.0', id: 9, result: 'SECRET' })
    expect(dropped).toEqual(['not-json', 'unknown-id'])
  })

  it('times a request out, and ignores an answer that comes after', async () => {
    vi.useFakeTimers()
    try {
      const { client, dropped, hear } = setUp({ timeoutMs: 1000 })
      const slow = client.request('initialize').catch((error: unknown) => String(error))
      const long = client.request('session/prompt', {}, { timeoutMs: null })
      await vi.advanceTimersByTimeAsync(60_000)
      await expect(slow).resolves.toContain('initialize was not answered in 1000 ms')
      hear({ jsonrpc: '2.0', id: 1, result: {} })
      hear({ jsonrpc: '2.0', id: 2, result: 'late is fine' })
      await expect(long).resolves.toBe('late is fine')
      expect(dropped).toEqual(['unknown-id'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a closed pipe fails every open request', async () => {
    const onClose = vi.fn()
    const { client, sent, end } = setUp({ onClose })
    const open = [client.request('a'), client.request('b', {}, { timeoutMs: null })].map((p) => expect(p).rejects.toThrow('the process exited'))
    end('the process exited')
    await Promise.all(open)
    await expect(client.request('c')).rejects.toThrow('the process exited')
    client.notify('d')
    expect(sent).toHaveLength(2)
    expect(onClose).toHaveBeenCalledWith(new Error('the process exited'))
  })

  it('sends no late answer to a request once the pipe has closed', async () => {
    let answer: (value: unknown) => void = () => {}
    const { sent, hear, end } = setUp({ onRequest: () => new Promise((resolve) => { answer = resolve }) })
    hear({ jsonrpc: '2.0', id: 'p', method: 'session/request_permission' })
    end()
    answer({})
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(sent).toEqual([])
  })
})
