/** Starting a session with a chosen agent (plan 8.1). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asPtyId, asSessionId } from '@shared/domain/ids'
import { renderApp } from './renderApp'
import { stays, until } from './helpers'
import { must } from './must'
import { twoProviders, withProviders } from './providerFixtures'

const OTHERS = 'aaaaaaaa-0000-0000-0000-000000000002'

/** The "+" of the folder labelled so. */
function plusOf(label: string): HTMLElement {
  const toggle = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === label)
  return must(toggle?.closest('[data-testid="project-group"]')?.querySelector<HTMLElement>('[data-testid="new-session-button"]'))
}
const items = (): string[] => [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)

/** Waits for the window to have heard that a second provider is on. */
async function ready(): Promise<void> {
  await until(() => document.querySelector('.provider-badge') !== null)
}

describe('starting a session with an agent', () => {
  it('lists the default agent first in a folder\'s "+", and starts in the one picked', async () => {
    const { fake } = await renderApp({}, withProviders({}, {}))
    await ready()
    await userEvent.click(plusOf('work-a'))
    await expect.element(page.getByTestId('new-in-folder-menu')).toBeVisible()
    expect(items()).toEqual(['New Claude session here', 'New Antigravity session here'])
    await userEvent.click(page.getByRole('menuitem', { name: 'New Antigravity session here' }))
    await until(() => fake.callsTo('newSessionInProject').length === 1)
    expect(fake.callsTo('newSessionInProject')[0]).toEqual(['/fixture/work-a', { provider: 'antigravity' }])
  })

  it('shows an agent that is on but not found as disabled, with the reason', async () => {
    await renderApp({}, withProviders({}, {}, twoProviders({ readiness: 'not-found' })))
    await ready()
    await userEvent.click(plusOf('repo-c'))
    const item = page.getByRole('menuitem', { name: 'New Antigravity session here' })
    await expect.element(item).toBeDisabled()
    await expect.element(item).toHaveAttribute('title', 'Antigravity was not found')
    expect(items()).toContain('New worktree…')
  })

  it('starts a signed-out agent, saying it will ask to sign in', async () => {
    const { fake } = await renderApp({}, withProviders({}, {}, twoProviders({ readiness: 'signed-out' })))
    await ready()
    await userEvent.click(plusOf('work-a'))
    const item = page.getByTestId('context-menu-new-session-antigravity')
    await expect.element(item).toMatchTextContent('Signed out: agy will ask you to sign in')
    await userEvent.click(item)
    await until(() => fake.callsTo('newSessionInProject').length === 1)
  })

  it('offers a signed-out agent in the worktree dialog, saying it will ask to sign in', async () => {
    await renderApp({}, withProviders({}, {}, twoProviders({ readiness: 'signed-out' })))
    await ready()
    await userEvent.click(plusOf('repo-c'))
    await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
    await expect.element(page.getByRole('group', { name: 'Agent' }).getByRole('button', { name: 'Antigravity' })).toBeEnabled()
    await expect.element(page.getByText('Antigravity is signed out: agy will ask you to sign in')).toBeVisible()
  })

  it('offers the agents from a group\'s "+" too', async () => {
    const opts = { library: { groups: [{ id: 'g1', name: 'Work' }], groupAssignments: { '/fixture/work-a': 'g1' } } }
    const { fake } = await renderApp(opts, withProviders(opts, {}))
    await ready()
    await userEvent.click(page.getByTestId('group-new-session-button'))
    await userEvent.click(page.getByRole('menuitem', { name: 'New Antigravity session in a folder…' }))
    await until(() => fake.callsTo('newSessionInPickedFolder').length === 1)
    expect(fake.callsTo('newSessionInPickedFolder')[0]).toEqual([{ provider: 'antigravity' }])
  })

  it('opens the tab at once when the answer already has a session', async () => {
    const id = 'aaaaaaaa-0000-0000-0000-000000000001'
    await renderApp({}, (fake) => {
      withProviders({}, { antigravity: [id] })(fake)
      fake.override('newSessionInProject', async () => {
        fake.state.sessions.push({ sessionId: id, title: 'Brand new chat', projectPath: '/fixture/work-a' })
        fake.state.imported.add(id)
        return { ptyId: asPtyId('new:1'), cwd: '/fixture/work-a', label: 'work-a', provider: 'antigravity', sessionId: asSessionId(id) }
      })
    })
    await ready()
    await userEvent.click(plusOf('work-a'))
    await userEvent.click(page.getByRole('menuitem', { name: 'New Antigravity session here' }))
    await expect.element(page.getByTestId('session-title')).toMatchTextContent('Brand new chat')
    expect(document.querySelectorAll('[data-testid="session-tab"]')).toHaveLength(1)
    expect(document.querySelector('[data-testid="pending-section"]')).toBeNull()
    expect(document.querySelector('[data-testid="pending-chat"]')).toBeNull()
  })

  it.each([
    { agent: 'Claude', other: 'Antigravity', antigravity: [OTHERS] },
    { agent: 'Antigravity', other: 'Claude', antigravity: [] },
  ])('a new $agent terminal does not take the session $other just made in the same folder', async ({ agent, antigravity }) => {
    const { fake } = await renderApp({}, withProviders({}, { antigravity }))
    fake.override('newSessionInProject', async () => ({
      ptyId: asPtyId('new:1'), cwd: '/fixture/work-a', label: 'work-a', provider: agent === 'Claude' ? 'claude' : 'antigravity', sessionId: null,
    }))
    await ready()
    await userEvent.click(plusOf('work-a'))
    await userEvent.click(page.getByRole('menuitem', { name: `New ${agent} session here` }))
    await until(() => document.querySelector('[data-testid="session-tab"]') !== null)
    fake.state.sessions.push({ sessionId: OTHERS, title: 'Made by the other agent', projectPath: '/fixture/work-a' })
    fake.state.imported.add(OTHERS)
    fake.emit('treeChanged', { sessions: null })
    await until(() => document.querySelector('[data-testid="sidebar"]')?.textContent.includes('Made by the other agent') === true)
    await stays(() => document.querySelector('[data-testid="session-tab"]')?.textContent.includes('Made by the other agent') === false, 500, 'the new terminal to stay its own tab')
  })

  it('has a choice of agent in the worktree dialog', async () => {
    const { fake } = await renderApp({}, withProviders({}, {}))
    await ready()
    await userEvent.click(plusOf('repo-c'))
    await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
    const choice = page.getByRole('group', { name: 'Agent' })
    await expect.element(choice.getByRole('button', { name: 'Claude' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(choice.getByRole('button', { name: 'Antigravity' }))
    await userEvent.fill(page.getByTestId('new-worktree-name'), 'species')
    await userEvent.click(page.getByTestId('new-worktree-next'))
    await userEvent.click(page.getByTestId('new-worktree-new-branch'))
    await expect.element(page.getByTestId('new-worktree-base-head')).toBeVisible()
    await userEvent.click(page.getByTestId('new-worktree-local-row').filter({ hasText: 'main' }))
    await userEvent.click(page.getByTestId('new-worktree-create'))
    await until(() => fake.callsTo('worktreeCreate').length === 1)
    expect(fake.callsTo('worktreeCreate')[0]?.[2]).toEqual({ provider: 'antigravity' })
  })
})
