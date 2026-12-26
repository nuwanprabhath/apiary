import { asSessionId } from '@shared/domain/ids'
import type { AgentProvider } from '../../src/main/providers/agent'
import { agentAdapter, type SessionIds } from '../../src/main/providers/agentAdapter'
import type { ProviderAdapter } from '../../src/main/providers/types'

/** Every program's own id is Apiary's, as for Claude. */
export const plainIds: SessionIds = {
  sessionIdFor: (_provider, id) => asSessionId(id), knownSession: (_provider, id) => asSessionId(id), nativeIdOf: (id) => id,
}

/** An agent's code as the rest of main has it. */
export const adapterOf = (agent: AgentProvider): ProviderAdapter =>
  agentAdapter(agent, { ids: plainIds, capabilities: () => agent.capabilities })
