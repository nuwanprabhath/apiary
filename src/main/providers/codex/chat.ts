/** Codex as a chat: one server for each, started when the chat is opened or made. */
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { fireAndForget } from '../../log/fireAndForget'
import type { AgentChat, AgentNewChatRequest } from '../agent'
import type { ChatSink } from '../types'
import { CodexEngine, type CodexChatDeps } from './engine'

export function createCodexChat(deps: CodexChatDeps): AgentChat {
  const { label } = PROVIDERS.codex.text
  const engineFor = (sessionId: SessionId, threadId: string, request: AgentNewChatRequest, sink: ChatSink): CodexEngine => {
    const { cwd, options, named, policy, forkOf } = request
    if (policy !== null) throw new Error(`${label} cannot be held to this session's restrictions`)
    if (forkOf !== null) throw new Error(`${label} cannot fork a conversation`)
    return new CodexEngine(deps, { sessionId, threadId, cwd, options, named }, sink)
  }

  return {
    open: (request, sink) => {
      const engine = engineFor(request.sessionId, request.nativeId, request, sink)
      // A failed start also shows in the chat's own state.
      fireAndForget(engine.begin('load'), 'chat')
      return engine
    },
    create: async (request, sink, closing) => {
      // It has no id until Codex gives it one.
      const engine = engineFor(asSessionId(''), '', request, sink)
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
