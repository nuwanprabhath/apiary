/** Codex has no parts yet: it is known to the registry, does nothing and starts nothing. */
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { SCREEN_PROFILES } from '@shared/screenProfiles'
import type { ProviderAdapter } from '../types'

export function createCodexAdapter(): ProviderAdapter {
  return {
    id: 'codex',
    capabilities: PROVIDER_CAPABILITIES.codex,
    source: null,
    screen: SCREEN_PROFILES.codex,
    launch: null,
    chat: null,
    conversations: null,
    accounts: null,
    oneShot: null,
    handover: null,
    usage: null,
    probe: () => Promise.resolve({ readiness: 'not-available', version: null }),
    close: null,
  }
}
