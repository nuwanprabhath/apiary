/** `agy acp` as a chat, and the conversations it keeps. */
import { createAcpChat } from '../acp/acpChat'
import { createAcpConversations, type AcpChatDeps, type AcpConversationsDeps } from '../acp/acpConversations'
import type { AgentChat, AgentConversations } from '../agent'
import { antigravityDialect } from './dialect'

export const createAntigravityChat = (deps: AcpChatDeps): AgentChat => createAcpChat(antigravityDialect, deps)

export const createAntigravityConversations = (deps: AcpConversationsDeps): AgentConversations => createAcpConversations(antigravityDialect, deps)
