import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SETTLED_BY_CODEX } from '../../../../src/main/providers/codex/client'
import { CodexError } from '../../../../src/main/providers/codex/rpc'
import { greetedCodex, scriptedCodex } from '../../../providers/codex/scripted'

const overloaded = { error: { code: -32001, message: 'Server overloaded; retry later.' } }

describe('the handshake', () => {
  it('is said once, with no version of JSON-RPC and nothing experimental, and tells the version', async () => {
    const { client, sent } = scriptedCodex()
    await expect(Promise.all([client.initialize('2.1.0'), client.initialize('2.1.0')])).resolves.toEqual([{ version: '0.180.0' }, { version: '0.180.0' }])
    expect(sent).toEqual([
      { method: 'initialize', id: 0, params: { clientInfo: { name: 'apiary', title: 'Apiary', version: '2.1.0' } } },
      { method: 'initialized' },
    ])
  })

  it('comes before every request, whenever that was asked', async () => {
    const { client, sent } = scriptedCodex({ 'model/list': [{ result: 'models' }] })
    await expect(client.request('model/list')).rejects.toThrow('before the handshake')
    void client.initialize('1')
    await expect(client.request('model/list')).resolves.toBe('models')
    expect(sent.map((m) => m.method)).toEqual(['initialize', 'initialized', 'model/list'])
  })
})

describe('requests', () => {
  it('are matched by id, whatever the order of the answers, and keep the error Codex gave', async () => {
    const { client, sent, hear } = await greetedCodex()
    const [first, second] = [client.request('thread/start', { cwd: '/p' }), client.request('thread/resume')]
    await vi.waitFor(() => { expect(sent).toHaveLength(4) })
    hear({ id: 2, error: { code: -32600, message: 'other provider', data: { type: 'modelProviderMismatch' } } })
    hear({ id: 1, result: { ok: true } })
    await expect(second).rejects.toMatchObject({ code: -32600, message: 'other provider', data: { type: 'modelProviderMismatch' } })
    await expect(first).resolves.toEqual({ ok: true })
  })

  it('an answer to nothing, and a line that is no message, are dropped with only the kind of it', async () => {
    const { client, dropped, hear, sent } = await greetedCodex()
    let settled = false
    const asked = client.request('model/list').finally(() => { settled = true })
    await vi.waitFor(() => { expect(sent).toHaveLength(3) })
    for (const line of [
      'WARN from a shell profile', '[]', { id: '1', result: {} }, { id: 1.5, result: {} }, { id: null, method: 'x' }, { method: 7 }, {}, { id: 1 },
      { id: 1, error: 'no' }, { id: 1, error: { code: 'x', message: 'y' } },
    ]) hear(line)
    expect(dropped).toEqual(['not-json', 'not-object', 'unknown-id', 'bad-id', 'bad-id', 'bad-method', 'bad-shape', 'bad-shape', 'bad-error', 'bad-error'])
    expect(settled).toBe(false)
    hear({ id: 1, result: 'here' })
    await expect(asked).resolves.toBe('here')
  })
})

describe('on a clock', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('a request Codex is too busy for is sent again after a wait, and given up after the fourth', async () => {
    const { client, asked } = await greetedCodex({ 'turn/start': [overloaded, overloaded, { result: 'taken' }], 'model/list': [overloaded] })
    const taken = client.request('turn/start', { threadId: 't' })
    await vi.advanceTimersByTimeAsync(249)
    expect(asked('turn/start')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_001)
    await expect(taken).resolves.toBe('taken')
    expect(asked('turn/start').map((m) => m.params)).toEqual([{ threadId: 't' }, { threadId: 't' }, { threadId: 't' }])
    expect(new Set(asked('turn/start').map((m) => m.id)).size).toBe(3)
    const never = client.request('model/list').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await never).toMatchObject({ code: -32001 })
    expect(asked('model/list')).toHaveLength(4)
  })

  it('no other error is tried again', async () => {
    const { client, asked } = await greetedCodex({ 'thread/start': [{ error: { code: -32603, message: 'broken' } }] })
    await expect(client.request('thread/start')).rejects.toThrow('broken')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked('thread/start')).toHaveLength(1)
  })

  it('one that is never answered ends, and its late answer is dropped', async () => {
    const { client, dropped, hear } = await greetedCodex()
    const late = client.request('model/list', {}, { timeoutMs: 50 }).catch(String)
    await vi.advanceTimersByTimeAsync(50)
    expect(await late).toBe('Error: model/list was not answered in 50 ms')
    hear({ id: 1, result: {} })
    expect(dropped).toEqual(['unknown-id'])
  })

  it('the program dying ends every request, also one waiting to be sent again, and takes no more', async () => {
    const onClose = vi.fn()
    const { client, sent, end } = await greetedCodex({ 'turn/start': [overloaded] }, { onClose })
    const open = client.request('thread/start').catch(String)
    const resting = client.request('turn/start').catch(String)
    await vi.advanceTimersByTimeAsync(10)
    end()
    end()
    expect(await Promise.all([open, resting])).toEqual(['Error: codex stopped (code 1)', 'Error: codex stopped (code 1)'])
    const before = sent.length
    await expect(client.request('model/list')).rejects.toThrow('codex stopped (code 1)')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent).toHaveLength(before)
    expect(onClose).toHaveBeenCalledExactlyOnceWith(new Error('codex stopped (code 1)'))
  })
})

describe('what Codex asks', () => {
  it('is answered under its own id, which is never one of ours', async () => {
    const onRequest = vi.fn(() => Promise.resolve({ decision: 'accept' }))
    const { sent, hear } = await greetedCodex({}, { onRequest })
    hear({ method: 'item/commandExecution/requestApproval', id: 0, params: { command: 'ls' } })
    hear({ method: 'item/fileChange/requestApproval', id: 'r-1' })
    await vi.waitFor(() => { expect(sent.slice(2)).toEqual([{ id: 0, result: { decision: 'accept' } }, { id: 'r-1', result: { decision: 'accept' } }]) })
    expect(onRequest).toHaveBeenCalledWith('item/commandExecution/requestApproval', { command: 'ls' }, 0)
  })

  it('is refused when nobody knows it or its reader breaks, so the turn never hangs', async () => {
    const lone = await greetedCodex()
    lone.hear({ method: 'item/hologram/requestApproval', id: 5 })
    await vi.waitFor(() => { expect(lone.sent.at(-1)).toEqual({ id: 5, error: { code: -32601, message: 'Method not found' } }) })
    const failing = await greetedCodex({}, { onRequest: (method) => Promise.reject(method === 'known' ? new CodexError(-32602, 'Bad form') : new Error('private detail')) })
    failing.hear({ method: 'known', id: 6 })
    failing.hear({ method: 'broken', id: 7 })
    await vi.waitFor(() => {
      expect(failing.sent.slice(2)).toEqual([{ id: 6, error: { code: -32602, message: 'Bad form' } }, { id: 7, error: { code: -32603, message: 'Internal error' } }])
    })
  })

  it('gets no answer once Codex has settled it', async () => {
    const { client, sent, hear } = await greetedCodex({ 'model/list': [{ result: 1 }] }, { onRequest: () => Promise.resolve(SETTLED_BY_CODEX) })
    hear({ method: 'item/tool/requestUserInput', id: 8 })
    await client.request('model/list')
    expect(sent.filter((m) => m.id === 8)).toEqual([])
  })

  it('passes on what it only tells', async () => {
    const onNotification = vi.fn()
    const { hear } = await greetedCodex({}, { onNotification })
    hear({ method: 'turn/started', params: { threadId: 't' }, emittedAtMs: 1 })
    expect(onNotification).toHaveBeenCalledExactlyOnceWith('turn/started', { threadId: 't' })
  })
})
