import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { createClaudeLaunch } from '../../src/main/providers/claude/claudeLaunch'
import type { ProviderAdapter } from '../../src/main/providers/types'
import { stubAccounts } from './launchAccounts'

/**
 * Claude's adapter as far as the services under test ask it: the real terminal launch, so a test sees the command
 * a person gets. `claudeBin` is read at each start, as the app reads it from the terminals.
 */
export function claudeAdapterStub(claudeBin: () => string | null = () => null): ProviderAdapter {
  const accounts = stubAccounts()
  return {
    id: 'claude',
    capabilities: PROVIDER_CAPABILITIES.claude,
    accounts: {},
    chat: { create: null },
    launch: createClaudeLaunch({
      claudeBin: () => claudeBin() ?? undefined, accounts, configRootFor: () => '/nowhere', elsewhere: async () => false,
    }),
  } as unknown as ProviderAdapter
}
