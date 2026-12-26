/** Whether a Claude helper (Regent, a resident, a background summary) may read a provider's sessions. */
import { asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { PrivacyFeature } from '@shared/domain/privacy'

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
    if (provider === 'claude') return true
    if (provider !== 'antigravity' || !deps.isEnabled(provider)) return false
    const consented = deps.gate.allows('helpersReadAntigravity')
    return consented
  }
}

export interface ReadAccessDeps {
  helpersMayRead: (provider: ProviderId) => boolean
  /** The provider of the chat that has the session open: its row may not have been scanned yet. */
  live: (sessionId: SessionId) => ProviderId | null
  stored: {
    providerOf: (sessionId: SessionId) => ProviderId | null
    /** A row whose provider this build does not know. */
    isUnknownProvider: (sessionId: SessionId) => boolean
  }
}

/** `helpersMayRead` asked about one session. */
export interface ReadAccess {
  /** Null for a session of a provider this build does not know. A session nobody has heard of is Claude's. */
  providerOf: (sessionId: string) => ProviderId | null
  mayReadProvider: (provider: ProviderId) => boolean
  may: (sessionId: string) => boolean
}

export function createReadAccess(deps: ReadAccessDeps): ReadAccess {
  const providerOf = (sessionId: string): ProviderId | null => {
    const id = asSessionId(sessionId)
    const live = deps.live(id)
    if (live !== null) return live
    return deps.stored.isUnknownProvider(id) ? null : deps.stored.providerOf(id) ?? 'claude'
  }
  return {
    providerOf,
    mayReadProvider: deps.helpersMayRead,
    may: (sessionId) => {
      const provider = providerOf(sessionId)
      return provider !== null && deps.helpersMayRead(provider)
    },
  }
}
