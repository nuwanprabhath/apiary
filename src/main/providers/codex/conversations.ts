/** The conversations Codex keeps, listed and read through a server that lives as long as the question. */
import { notReadyText } from '@shared/providers'
import type { AgentConversations } from '../agent'
import type { CodexRuns } from './server'
import { listConversations, readConversation } from './threads'

export interface CodexConversationsDeps {
  runs: CodexRuns
  /** Nothing is started while this is false. */
  isOn: () => boolean
}

/** Neither opens the conversation: a terminal that is on it keeps it. */
export function createCodexConversations({ runs, isOn }: CodexConversationsDeps): AgentConversations {
  return {
    list: () => (isOn() ? runs.ask('list', listConversations) : Promise.resolve([])),
    load: (nativeId) => (isOn()
      ? runs.ask('load', (client) => readConversation(client, nativeId))
      : Promise.reject(new Error(notReadyText('codex', 'off')))),
  }
}
