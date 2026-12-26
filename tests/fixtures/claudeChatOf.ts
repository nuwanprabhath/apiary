import { createClaudeChat, type ClaudeChatDeps } from '../../src/main/chat/claudeChat'
import type { ProviderChat } from '../../src/main/providers/types'

/** What a `ChatManager` under test asks for a provider's chat: Claude's, on the test's process seams. */
export function claudeChatOf(deps: ClaudeChatDeps): () => ProviderChat {
  const chat = createClaudeChat(deps)
  return () => chat
}
