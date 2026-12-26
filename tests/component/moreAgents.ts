/** The fourth agent as if it were released, and a fifth that no release has: what the screens for many agents are tried with. */
import { onTestFinished } from 'vitest'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import type { ProviderInfo, ProvidersState } from '@shared/domain/provider'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { PROVIDERS } from '@shared/providers'
import type { FakeApiary } from './fakeApiary'

const invented = (id: string, label: string, letters: string): ProviderId => {
  const from = PROVIDERS.codex
  Object.assign(PROVIDERS, { [id]: { ...from, id, helpersRead: null, text: { ...from.text, label, product: label, command: id }, badge: { ...from.badge, letters } } })
  if (!PROVIDER_IDS.some((known) => known === id)) Object.assign(PROVIDER_IDS, { [PROVIDER_IDS.length]: id })
  return id as ProviderId
}

/** Codex and the fifth are previews; the fourth is released. Goes with `withAgents`: the fake's settings do not know the fifth. */
export function fiveAgents(): ProviderId[] {
  const fourth: ProviderId = 'opencode'
  const fifth = invented('fifth', 'Fifth Agent', 'FA')
  PROVIDERS[fourth].status = 'released'
  return ['claude', 'antigravity', 'codex', fourth, fifth]
}

/** For this test, an agent whose sessions Claude's helpers may never read. */
export function neverReadBy(id: ProviderId): void {
  const { helpersRead } = PROVIDERS[id]
  PROVIDERS[id].helpersRead = null
  onTestFinished(() => { PROVIDERS[id].helpersRead = helpersRead })
}

export const agentInfo = (id: ProviderId, more: Partial<ProviderInfo> = {}): ProviderInfo => ({
  id, enabled: true, readiness: 'ready', version: '1.0.0', capabilities: PROVIDERS.antigravity.capabilities, models: null, ...more,
})

/** For `renderApp`'s `arrange`: these agents, whether or not this build has them. */
export const withAgents = (providers: ProviderInfo[], defaultProvider: ProviderId = 'claude') => (fake: FakeApiary): void => {
  const state: ProvidersState = { defaultProvider, providers }
  fake.override('providersState', async () => state)
}

export const meterOf = (provider: ProviderId, more: Partial<StatusBarItem> = {}): StatusBarItem => ({
  pluginId: `${provider}-usage`, provider, id: 'usage', icon: 'gauge', text: 'Five Hour 12% (3:10 pm)', short: '12%',
  title: `${PROVIDERS[provider].text.label} usage`, tone: 'normal', action: { kind: 'panel' }, detail: [], ...more,
})
