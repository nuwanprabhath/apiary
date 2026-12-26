import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import type { FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { AGY_OFF, AGY_ON, arrangeProviders } from './providersKit'
import { renderApp } from './renderApp'

const agent = (id: string) => page.getByTestId(`agent-here-${id}`)
const has = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null
const csvIsAntigravity = (fake: FakeApiary): void => {
  const csv = fake.state.sessions.find((s) => s.sessionId === STD.csv.id)
  if (csv !== undefined) csv.provider = 'antigravity'
}

describe('the sidebar with nothing imported', () => {
  it('counts each agent’s sessions and opens the import with a click, or with Enter', async () => {
    await renderApp({ imported: 'none' }, (fake) => { arrangeProviders(fake, { antigravity: AGY_ON }); csvIsAntigravity(fake) })
    await expect.element(agent('claude')).toMatchTextContent('3 sessions')
    await expect.element(agent('antigravity')).toMatchTextContent('Antigravity 1.6.3')
    await expect.element(agent('antigravity')).toMatchTextContent('1 session')
    expect(has('agent-here-codex')).toBe(false)

    await userEvent.click(page.getByTestId('sidebar-import'))
    await expect.element(page.getByTestId('import-dialog')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await until(() => !has('import-dialog'))
    ;(page.getByTestId('sidebar-import').element() as HTMLElement).focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(page.getByTestId('import-select-all'))
    await userEvent.click(page.getByTestId('import-confirm'))
    await until(() => page.getByTestId('session-item').elements().length === 4)
    expect(has('sidebar-empty')).toBe(false)
  })

  it('counts removed sessions apart, and still offers the import when nothing else is there', async () => {
    const remove = (ids: string[]) => (fake: FakeApiary): void => { for (const id of ids) { fake.state.imported.add(id); fake.state.archived.add(id) } }
    await renderApp({ imported: 'none' }, remove([STD.csv.id]))
    await expect.element(agent('claude')).toMatchTextContent('3 sessions')
    expect(agent('claude').element().textContent).not.toContain('removed')

    await renderApp({ imported: 'none' }, remove(Object.values(STD).map((s) => s.id)))
    await expect.element(agent('claude')).toMatchTextContent('4 removed')
    await expect.element(page.getByTestId('sidebar-import')).toBeVisible()
  })

  it('names an agent that is installed but off, and leaves switching it on to the person', async () => {
    const { fake } = await renderApp({ imported: 'none' }, (f) => {
      arrangeProviders(f, { antigravity: AGY_OFF })
      f.state.programs.antigravity = { readiness: 'ready', version: '1.6.3' }
    })
    await expect.element(agent('antigravity')).toMatchTextContent('Antigravity 1.6.3')
    await userEvent.click(page.getByTestId('agent-here-settings-antigravity'))
    await expect.element(page.getByTestId('provider-block-antigravity')).toBeVisible()
    expect(fake.state.settings.providers.antigravity.enabled).toBe(false)
  })

  it('says where to set up an agent that is on and was not found', async () => {
    await renderApp({ sessions: [] }, (f) => { f.state.programs.claude = { readiness: 'not-found', version: null } })
    await expect.element(agent('claude')).toMatchTextContent('Not found')
    await userEvent.click(page.getByRole('button', { name: 'Set it up' }))
    await expect.element(page.getByTestId('provider-state-claude')).toMatchTextContent('Not found')
  })

  it('leaves out an agent that is off and not installed', async () => {
    const { fake } = await renderApp({ imported: 'none' }, (f) => { f.state.programs.antigravity = { readiness: 'not-found', version: null } })
    await until(() => fake.callsTo('providersProbe').some(([id]) => id === 'antigravity'))
    await expect.element(agent('claude')).toBeVisible()
    expect(has('agent-here-antigravity')).toBe(false)
  })

  it('with no sessions found, says how to start one, and offers the import once a scan finds some', async () => {
    const { fake } = await renderApp({ sessions: [] })
    await expect.element(page.getByTestId('nothing-to-import')).toBeVisible()
    await expect.element(agent('claude')).toMatchTextContent('No sessions found')
    expect(has('sidebar-import')).toBe(false)

    fake.state.sessions.push({ sessionId: STD.csv.id, title: STD.csv.title, projectPath: '/fixture/work-a', messages: [] })
    fake.emit('treeChanged', { sessions: null })
    await expect.element(page.getByTestId('sidebar-import')).toBeVisible()
    const asked = fake.callsTo('discovered').length
    // A session that writes changes the tree every second, and each listing runs other agents' programs.
    fake.emit('treeChanged', { sessions: null })
    fake.emit('treeChanged', { sessions: null })
    await until(() => fake.callsTo('tree').length > 2)
    expect(fake.callsTo('discovered')).toHaveLength(asked)
  })
})
