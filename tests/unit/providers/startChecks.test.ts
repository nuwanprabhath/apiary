import { describe, expect, it, vi } from 'vitest'
import { emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { watchingStarts } from '../../../src/main/providers/startChecks'
import type { ChatRequest, ChatSink, NewChatRequest, OneShot, ProviderAdapter } from '../../../src/main/providers/types'

const SESSION = asSessionId('11111111-1111-4111-8111-111111111111')
const nobody: ChatSink = { changed: () => {}, moved: () => {} }
const request = { cwd: '/' } as ChatRequest & NewChatRequest

function watched(create: () => Promise<never> = () => Promise.reject(new Error('agy was not found')), run = vi.fn<OneShot['run']>()) {
  const failed = vi.fn()
  let sink: ChatSink = nobody
  const adapter = watchingStarts({
    chat: { open: (_request: ChatRequest, given: ChatSink) => { sink = given }, create },
    oneShot: () => ({ busy: false, cancel: () => {}, run }),
  } as unknown as ProviderAdapter, failed)
  return { adapter, failed, sink: () => sink }
}

describe('a start that failed', () => {
  it('is told when a chat stops with an error, and not when it was only stopped', () => {
    const heard = vi.fn()
    const { adapter, failed, sink } = watched()
    adapter.chat?.open(request, { ...nobody, changed: heard })
    sink().changed({ ...emptyChatState(SESSION, 'claude'), status: 'exited', error: null })
    expect(failed).not.toHaveBeenCalled()
    sink().changed({ ...emptyChatState(SESSION, 'claude'), status: 'exited', error: 'command not found: claude' })
    expect([failed.mock.calls.length, heard.mock.calls.length]).toEqual([1, 2])
  })

  it('is told when a chat could not be made, and not when it was closed meanwhile', async () => {
    const { adapter, failed } = watched()
    const closing = new AbortController()
    await expect(adapter.chat?.create?.(request, nobody, closing.signal)).rejects.toThrow('not found')
    closing.abort()
    await expect(adapter.chat?.create?.(request, nobody, closing.signal)).rejects.toThrow('not found')
    expect(failed).toHaveBeenCalledOnce()
  })

  it('is told when a one-off run fails', async () => {
    const run = vi.fn<OneShot['run']>().mockResolvedValueOnce('ok').mockRejectedValueOnce(new Error('exit 127'))
    const { adapter, failed } = watched(undefined, run)
    const ask = () => adapter.oneShot?.().run({ prompt: 'p', timeoutMs: 1000, what: 'a theme', tag: 't' })
    expect(await ask()).toBe('ok')
    expect(failed).not.toHaveBeenCalled()
    await expect(ask()).rejects.toThrow('exit 127')
    expect(failed).toHaveBeenCalledOnce()
  })
})
