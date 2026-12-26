/** `agy acp` as a chat: one process per chat, started when the chat is opened or made. */
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { fireAndForget } from '../../log/fireAndForget'
import type { ChatRequest, ChatSink, ProviderChat } from '../types'
import { AntigravityEngine } from './acpEngine'
import type { AntigravityChatDeps } from './conversations'

export type { AntigravityChatDeps }

/** A new conversation has no id until agy gives it one. */
const NOT_YET = asSessionId('')

export function createAntigravityChat(deps: AntigravityChatDeps): ProviderChat {
  const engineFor = (sessionId: SessionId, request: Omit<ChatRequest, 'sessionId' | 'fresh' | 'forkOf'>, sink: ChatSink): AntigravityEngine =>
    new AntigravityEngine(deps, { sessionId, cwd: request.cwd, options: request.options }, sink)

  return {
    open: (request, sink) => {
      if (request.forkOf !== null) throw new Error('Antigravity cannot fork a conversation')
      const engine = engineFor(request.sessionId, request, sink)
      // A failed start also shows in the chat's own state.
      fireAndForget(engine.begin('load'), 'chat')
      return engine
    },
    create: async (request, sink, closing) => {
      const engine = engineFor(NOT_YET, request, sink)
      const stop = (): void => { fireAndForget(engine.stop(), 'chat') }
      closing.addEventListener('abort', stop, { once: true })
      try {
        await engine.begin('new')
        return engine
      } catch (e) {
        await engine.stop()
        throw e
      } finally {
        closing.removeEventListener('abort', stop)
      }
    },
  }
}
