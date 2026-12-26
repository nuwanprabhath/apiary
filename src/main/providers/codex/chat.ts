/** Codex as a chat. */
import type { AgentChat } from '../agent'
import { programChat } from '../program/programChat'
import { CodexEngine, type CodexChatDeps } from './engine'

export const createCodexChat = (deps: CodexChatDeps): AgentChat => programChat((spec, sink) => new CodexEngine(deps, spec, sink))
