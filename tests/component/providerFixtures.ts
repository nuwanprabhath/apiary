/** A second provider switched on, and sessions that belong to it, over the fake that knows Claude alone. */
import { asSessionId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES, type ProviderInfo, type ProvidersState } from '@shared/domain/provider'
import type { ProjectNode, SessionNode } from '@shared/types'
import { createFakeApiary, type FakeApiary } from './fakeApiary'
import { FAKE_PROVIDERS } from './fake/providers'
import type { FakeOptions } from './fake/state'

export function twoProviders(change: Partial<ProviderInfo> = {}, defaultProvider: ProvidersState['defaultProvider'] = 'claude'): ProvidersState {
  return {
    defaultProvider,
    providers: FAKE_PROVIDERS.providers.map((p) => (p.id === 'antigravity'
      ? { ...p, enabled: true, readiness: 'ready', capabilities: PROVIDER_CAPABILITIES.antigravity, ...change }
      : p)),
  }
}

export interface Tags {
  /** Sessions that are Antigravity's. */
  antigravity?: string[]
  /** Which session each one was switched from, by id. */
  continuedFrom?: Record<string, string>
}

function tag(nodes: ProjectNode[], tags: Tags): ProjectNode[] {
  const one = (s: SessionNode): SessionNode => {
    const from = tags.continuedFrom?.[s.sessionId]
    return {
      ...s,
      provider: tags.antigravity?.includes(s.sessionId) === true ? 'antigravity' : s.provider,
      continuedFrom: from === undefined ? s.continuedFrom : asSessionId(from),
    }
  }
  return nodes.map((n) => ({ ...n, sessions: n.sessions.map(one), children: tag(n.children, tags) }))
}

/** For `renderApp`'s `arrange`: switches Antigravity on and gives it the tagged sessions. */
export function withProviders(opts: FakeOptions, tags: Tags, state: ProvidersState = twoProviders()): (fake: FakeApiary) => void {
  return (fake) => {
    const plain = createFakeApiary(opts)
    fake.override('providersState', async () => state)
    // The import list and the Active list name the same sessions, so they carry the same agents.
    const tagged = <T extends { provider: SessionNode['provider'] }>(row: T, id: string): T =>
      (tags.antigravity?.includes(id) === true ? { ...row, provider: 'antigravity' } : row)
    // A second fake answers, after taking on whatever the test has since changed.
    const current = (): FakeApiary => {
      plain.state.sessions = fake.state.sessions
      plain.state.imported = fake.state.imported
      plain.state.tabs = fake.state.tabs
      plain.state.chats = fake.state.chats
      return plain
    }
    fake.override('discovered', async () => (await current().discovered()).map((d) => tagged(d, d.sessionId)))
    fake.override('activeTabs', async () => (await current().activeTabs()).map((t) => tagged(t, t.key)))
    fake.override('tree', async () => tag(await current().tree(), tags))
  }
}
