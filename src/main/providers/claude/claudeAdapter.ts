/**
 * Claude as a provider: parts that exist already, collected. The chat and the handover writer live
 * in `chat/`, which `providers/` must not import, so they are passed in.
 */
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { SCREEN_PROFILES } from '@shared/screenProfiles'
import type { LaunchAccounts } from '../../accounts/accountService'
import type { SessionSource } from '../../sources/sessionSource'
import type { HandoverWriter, OneShot, ProviderAdapter, ProviderChat } from '../types'
import { createClaudeLaunch, type ClaudeLaunchDeps } from './claudeLaunch'

export interface ClaudeAdapterDeps {
  source: SessionSource
  accounts: LaunchAccounts
  oneShot: () => OneShot
  launch: ClaudeLaunchDeps
  chat: ProviderChat
  handover: HandoverWriter
}

export function createClaudeAdapter(deps: ClaudeAdapterDeps): ProviderAdapter {
  return {
    id: 'claude',
    capabilities: PROVIDER_CAPABILITIES.claude,
    source: deps.source,
    screen: SCREEN_PROFILES.claude,
    launch: createClaudeLaunch(deps.launch),
    chat: deps.chat,
    conversations: null,
    accounts: deps.accounts,
    oneShot: deps.oneShot,
    handover: deps.handover,
    usage: null,
    probe: () => Promise.resolve({ readiness: 'ready', version: null }),
    close: null,
  }
}
