import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { FIXTURE_SESSIONS, type FakeApiary, type FakeSession } from '../fakeApiary'
import { until } from '../helpers'
import { AGY_OFF, AGY_ON, agyWithout, arrangeProviders } from '../providersKit'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

const has = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null
const bothAgents = (fake: FakeApiary): void => {
  arrangeProviders(fake, { antigravity: AGY_ON })
  const csv = fake.state.sessions.find((s) => s.sessionId === STD.csv.id)
  if (csv !== undefined) csv.provider = 'antigravity'
}

describe('UI: importing sessions', () => {
  it('nothing imported, sessions of two agents found, and the dialog over it', async () => {
    await renderApp({ imported: 'none' }, bothAgents)
    await until(() => has('agent-here-antigravity'))
    await reviewUi('nothing imported two agents')
    await reviewUi('import dialog', {
      open: async () => {
        await userEvent.click(page.getByTestId('sidebar-import'))
        await until(() => has('import-session-checkbox'))
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
  })

  it('the dialog with an imported, a new and a removed session in one folder, at rest and with everything selected', async () => {
    const also = (id: string, title: string, projectPath: string): FakeSession => ({ sessionId: id, title, projectPath })
    const removed = also(
      '77777777-7777-7777-7777-777777777777',
      'A session whose name is long enough to need cutting: the export writes an empty file when the first column holds a date',
      '/fixture/work-a',
    )
    const onlyRemoved = also('88888888-8888-8888-8888-888888888888', 'Alone in its folder', '/fixture/work-z')
    const { fake } = await renderApp({
      imported: 'none',
      sessions: [...FIXTURE_SESSIONS, also('66666666-6666-6666-6666-666666666666', 'Not imported yet', '/fixture/work-a'), removed, onlyRemoved],
    }, (f) => {
      for (const id of [STD.csv.id, removed.sessionId, onlyRemoved.sessionId]) f.state.imported.add(id)
      for (const id of [removed.sessionId, onlyRemoved.sessionId]) f.state.archived.add(id)
    })
    fake.emit('openImportDialog')
    await until(() => has('import-session-checkbox'))
    await reviewUi('import dialog removed session')
    await userEvent.click(page.getByTestId('import-select-all'))
    await reviewUi('import dialog removed session select all')
  })

  it('nothing imported, every session found was removed', async () => {
    await renderApp({ imported: 'none' }, (fake) => {
      for (const { id } of Object.values(STD)) { fake.state.imported.add(id); fake.state.archived.add(id) }
    })
    await until(() => has('sidebar-import'))
    await reviewUi('nothing imported all removed')
  })

  it('nothing imported, another agent installed and off', async () => {
    await renderApp({ imported: 'none' }, (fake) => {
      arrangeProviders(fake, { antigravity: AGY_OFF })
      fake.state.programs.antigravity = { readiness: 'ready', version: '1.6.3' }
    })
    await until(() => has('agent-here-settings-antigravity'))
    await reviewUi('nothing imported agent off')
  })

  it('nothing imported, sessions found of agents whose programs were not', async () => {
    await renderApp({ imported: 'none' }, (fake) => {
      bothAgents(fake)
      for (const id of ['claude', 'antigravity'] as const) fake.state.programs[id] = { readiness: 'not-found', version: null }
    })
    await until(() => has('agent-here-settings-claude') && has('agent-here-settings-antigravity'))
    await reviewUi('nothing imported programs not found')
  })

  it('the dialog, with an agent that cannot list its own sessions', async () => {
    const { fake } = await renderApp({ imported: 'none' }, (f) => { arrangeProviders(f, { antigravity: agyWithout({ import: false }) }) })
    fake.emit('openImportDialog')
    await until(() => has('import-session-checkbox'))
    await reviewUi('import dialog agent not listed')
  })

  it('nothing found at all', async () => {
    await renderApp({ sessions: [] }, (fake) => { arrangeProviders(fake, { antigravity: { enabled: true, readiness: 'not-found', version: null } }) })
    await until(() => has('nothing-to-import'))
    await reviewUi('nothing imported nothing found')
  })
})
