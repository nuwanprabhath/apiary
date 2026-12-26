/** An ACP agent as a chat. */
import type { AgentChat } from '../agent'
import { programChat } from '../program/programChat'
import { AcpEngine } from './acpEngine'
import type { AcpChatDeps } from './acpConversations'
import type { AcpDialect } from './dialect'

export const createAcpChat = (dialect: AcpDialect, deps: AcpChatDeps): AgentChat =>
  programChat((spec, sink) => new AcpEngine(dialect, deps, spec, sink))
