/** Whether one of Apiary's helpers (Regent, a resident, a background summary) may read a provider's sessions. */
import { asSessionId, type ProviderId, type SessionId, type SessionProvider } from '@shared/domain/ids'
import { UNRECORDED_PROVIDER } from '@shared/domain/provider'
import type { PrivacyFeature } from '@shared/domain/privacy'
import { PROVIDERS } from '@shared/providers'

export interface HelperAccessDeps {
  isEnabled: (provider: ProviderId) => boolean
  gate: { allows: (feature: PrivacyFeature) => boolean }
}

/**
 * `helpersMayRead`, asked at the moment of each read, never once when a watch or a queue began:
 * the answer changes with the switch in Settings and with the consent.
 */
export function createHelperAccess(deps: HelperAccessDeps): (provider: ProviderId) => boolean {
  return function helpersMayRead(provider) {
    const { helpersRead } = PROVIDERS[provider]
    if (helpersRead === 'free') return true
    if (helpersRead === null || !deps.isEnabled(provider)) return false
    const consented = deps.gate.allows(helpersRead)
    return consented
  }
}

export interface ReadAccessDeps {
  helpersMayRead: (provider: ProviderId) => boolean
  /** The provider of the chat that has the session open: its row may not have been scanned yet. */
  live: (sessionId: SessionId) => ProviderId | null
  stored: {
    providerOf: (sessionId: SessionId) => SessionProvider | null
  }
}

/** `helpersMayRead` asked about one session. */
export interface ReadAccess {
  /** `UNRECORDED_PROVIDER` for a session nobody has heard of. */
  providerOf: (sessionId: string) => SessionProvider
  /** Never true for an agent this build does not know: no consent names it. */
  mayReadProvider: (provider: SessionProvider) => boolean
  may: (sessionId: string) => boolean
}

export function createReadAccess(deps: ReadAccessDeps): ReadAccess {
  const providerOf = (sessionId: string): SessionProvider => {
    const id = asSessionId(sessionId)
    return deps.live(id) ?? deps.stored.providerOf(id) ?? UNRECORDED_PROVIDER
  }
  const mayReadProvider = (provider: SessionProvider): boolean => provider !== 'unknown' && deps.helpersMayRead(provider)
  return { providerOf, mayReadProvider, may: (sessionId) => mayReadProvider(providerOf(sessionId)) }
}
