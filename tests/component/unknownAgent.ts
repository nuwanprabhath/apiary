/** Sessions of an agent this Apiary does not know, as main reports them, over the fake that knows Claude alone. */
import type { ProjectNode } from '@shared/types'
import { createFakeApiary, type FakeApiary } from './fakeApiary'
import type { FakeOptions } from './fake/state'

const tag = (nodes: ProjectNode[], ids: string[]): ProjectNode[] => nodes.map((n) => ({
  ...n,
  sessions: n.sessions.map((s) => (ids.includes(s.sessionId) ? { ...s, provider: 'unknown' as const } : s)),
  children: tag(n.children, ids),
}))

/** For `renderApp`'s `arrange`: the sessions named are nobody's this build knows. */
export function withUnknownAgent(opts: FakeOptions, ids: string[]): (fake: FakeApiary) => void {
  return (fake) => {
    const plain = createFakeApiary(opts)
    const current = (): FakeApiary => {
      plain.state.sessions = fake.state.sessions
      plain.state.imported = fake.state.imported
      plain.state.archived = fake.state.archived
      plain.state.tabs = fake.state.tabs
      return plain
    }
    const row = <T extends object>(r: T, id: string): T => (ids.includes(id) ? { ...r, provider: 'unknown' } : r)
    fake.override('tree', async () => tag(await current().tree(), ids))
    fake.override('discovered', async () => (await current().discovered()).map((d) => row(d, d.sessionId)))
    fake.override('activeTabs', async () => (await current().activeTabs()).map((t) => row(t, t.key)))
  }
}
