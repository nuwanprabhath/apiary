import { createClaudeChat, type ClaudeChatDeps } from '../../src/main/chat/claudeChat'
import type { ProviderChat } from '../../src/main/providers/types'
import { must } from './must'
import { adapterOf } from './plainIds'
import { claudeAgentStub } from './claudeAdapterStub'

/** What a `ChatManager` under test asks for a provider's chat: Claude's, on the test's process seams. */
export function claudeChatOf(deps: ClaudeChatDeps): () => ProviderChat {
  const chat = must(adapterOf({ ...claudeAgentStub(), chat: createClaudeChat(deps) }).chat, 'a chat')
  return () => chat
}
