/** An agent as a chat: one process for each, started when the chat is opened or made. */
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { fireAndForget } from '../../log/fireAndForget'
import type { AgentChat, AgentNewChatRequest } from '../agent'
import type { ChatEngine, ChatSink } from '../types'

interface ProgramEngine extends ChatEngine {
  /** Starts the program and brings the chat to where it can take a message. Rejects when it cannot. */
  begin(kind: 'new' | 'load'): Promise<void>
}

/** The conversation an engine is made for. `nativeId`: the agent's own id for it, '' until it has given one, as is `sessionId`. */
export type ProgramChatSpec = Pick<AgentNewChatRequest, 'cwd' | 'options' | 'named' | 'forkOf'> & { sessionId: SessionId; nativeId: string }

/** A new conversation has no id until the agent gives it one. */
const NOT_YET = { sessionId: asSessionId(''), nativeId: '' }

export function programChat(engineFor: (spec: ProgramChatSpec, sink: ChatSink) => ProgramEngine): AgentChat {
  return {
    open: ({ sessionId, nativeId, cwd, options, named, forkOf }, sink) => {
      // A fork is a new conversation, whose id the agent picks: `create`.
      if (forkOf !== null) throw new Error('A fork cannot be opened under an id Apiary picked')
      const engine = engineFor({ sessionId, nativeId, cwd, options, named, forkOf }, sink)
      // A failed start also shows in the chat's own state.
      fireAndForget(engine.begin('load'), 'chat')
      return engine
    },
    create: async ({ cwd, options, named, forkOf }, sink, closing) => {
      const engine = engineFor({ ...NOT_YET, cwd, options, named, forkOf }, sink)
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
