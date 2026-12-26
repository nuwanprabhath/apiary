import type { AgentProvider } from '../../src/main/providers/agent'
import { createClaudeAdapter, type ClaudeAdapterDeps } from '../../src/main/providers/claude/claudeAdapter'
import type { ProviderAdapter } from '../../src/main/providers/types'
import { stubAccounts } from './launchAccounts'
import { adapterOf } from './plainIds'

const unused = (): never => { throw new Error('not used') }

export function claudeAgentStub(claudeBin: () => string | null = () => null, running: ClaudeAdapterDeps['running'] = async () => []): AgentProvider {
  const accounts = stubAccounts()
  return createClaudeAdapter({
    source: null as never, accounts, oneShot: unused, handover: { write: unused }, chat: { open: unused, create: null }, running, searchPath: false, endRuns: async () => {}, ownStartMode: () => 'auto',
    launch: { claudeBin: () => claudeBin() ?? undefined, accounts, configRootFor: () => '/nowhere' },
  })
}

/**
 * Claude's adapter as far as the services under test ask it: the real terminal launch, so a test sees the command
 * a person gets. `claudeBin` is read at each start, as the app reads it from the terminals.
 */
export function claudeAdapterStub(claudeBin: () => string | null = () => null): ProviderAdapter {
  return adapterOf(claudeAgentStub(claudeBin))
}
