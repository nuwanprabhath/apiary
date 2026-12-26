/** Antigravity switched on, and sessions that belong to it. */
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import type { ProviderInfo } from '@shared/domain/provider'
import { AGY_ON, arrangeProviders } from './providersKit'
import type { FakeApiary } from './fakeApiary'
import type { FakeOptions } from './fake/state'

export interface Agents {
  /** Antigravity, where it differs from switched on and ready. */
  antigravity: Partial<ProviderInfo>
  defaultProvider: ProviderId
}

export function twoProviders(antigravity: Partial<ProviderInfo> = {}, defaultProvider: ProviderId = 'claude'): Agents {
  return { antigravity, defaultProvider }
}

export interface Tags {
  /** Sessions that are Antigravity's. */
  antigravity?: string[]
  /** Which session each one was switched from, by id. */
  continuedFrom?: Record<string, string>
}

/** For `renderApp`'s `arrange`: switches Antigravity on and gives it the tagged sessions. */
export function withProviders(_opts: FakeOptions, tags: Tags, agents: Agents = twoProviders()): (fake: FakeApiary) => void {
  return (fake) => {
    arrangeProviders(fake, { antigravity: { ...AGY_ON, ...agents.antigravity } }, agents.defaultProvider)
    for (const s of fake.state.sessions) {
      const from = tags.continuedFrom?.[s.sessionId]
      if (tags.antigravity?.includes(s.sessionId) === true) s.provider = 'antigravity'
      if (from !== undefined) s.continuedFrom = asSessionId(from)
    }
  }
}
