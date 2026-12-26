/** An ACP agent as a chat: one process per chat, started when the chat is opened or made. */
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { fireAndForget } from '../../log/fireAndForget'
import type { AgentChat, AgentNewChatRequest } from '../agent'
import type { ChatSink } from '../types'
import { AcpEngine } from './acpEngine'
import type { AcpChatDeps } from './acpConversations'
import type { AcpDialect } from './dialect'

/** A new conversation has no id until the agent gives it one. */
const NOT_YET = asSessionId('')

export function createAcpChat(dialect: AcpDialect, deps: AcpChatDeps): AgentChat {
  const { text: { label }, capabilities } = PROVIDERS[dialect.id]
  const engineFor = (sessionId: SessionId, nativeId: string, request: AgentNewChatRequest, sink: ChatSink): AcpEngine => {
    const { cwd, options, named, policy, forkOf } = request
    if (policy !== null) throw new Error(`${label} cannot be held to this session's restrictions`)
    if (forkOf !== null && capabilities.chat?.fork !== true) throw new Error(`${label} cannot fork a conversation`)
    return new AcpEngine(dialect, deps, { sessionId, nativeId, cwd, options, named, forkOf }, sink)
  }

  return {
    open: (request, sink) => {
      // A fork is a new conversation, whose id the agent picks: `create`.
      if (request.forkOf !== null) throw new Error('A fork cannot be opened under an id Apiary picked')
      const engine = engineFor(request.sessionId, request.nativeId, request, sink)
      // A failed start also shows in the chat's own state.
      fireAndForget(engine.begin('load'), 'chat')
      return engine
    },
    create: async (request, sink, closing) => {
      const engine = engineFor(NOT_YET, '', request, sink)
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
