/** Starting a session with a chosen agent (plan 8.1). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asPtyId, asSessionId } from '@shared/domain/ids'
import { renderApp } from './renderApp'
import { stays, until } from './helpers'
import { must } from './must'
import { twoProviders, withProviders } from './providerFixtures'
import { arrangeProviders } from './providersKit'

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

  it('names the agent on the button that stops a new session with no tab', async () => {
    await renderApp({}, withProviders({}, {}))
    await ready()
    await userEvent.click(plusOf('work-a'))
    await userEvent.click(page.getByRole('menuitem', { name: 'New Antigravity session here' }))
    await userEvent.click(page.getByTestId('session-tab-close'))
    await expect.element(page.getByTestId('pending-stop')).toHaveAttribute('title', 'Stop Antigravity')
  })

  it('opens the tab at once when the answer already has a session', async () => {
    const id = 'aaaaaaaa-0000-0000-0000-000000000001'
    await renderApp({}, (fake) => {
      withProviders({}, {})(fake)
      fake.override('newSessionInProject', async () => {
        fake.state.sessions.push({ sessionId: id, title: 'Brand new chat', projectPath: '/fixture/work-a', provider: 'antigravity' })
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
    // Where its new sessions open in the chat, main starts no terminal (below).
    { all: 'the chat', settings: { transcriptChat: true, newSessionsInChat: true, providerOptions: { opencode: { newInChat: false } } } },
    { all: 'a terminal', settings: { transcriptChat: false, newSessionsInChat: false, providerOptions: { opencode: { openAs: 'chat' as const } } } },
  ])('a new terminal that has its session already opens on the terminal, with $all for all agents', async ({ settings }) => {
    const id = asSessionId('aaaaaaaa-0000-0000-0000-000000000003')
    await renderApp({ settings }, (fake) => {
      arrangeProviders(fake, { opencode: { enabled: true, readiness: 'ready' } })
      fake.override('newSessionInProject', async () => {
        fake.state.sessions.push({ sessionId: id, title: 'New session', projectPath: '/fixture/work-a', provider: 'opencode' })
        fake.state.imported.add(id)
        // As main: a terminal named beforehand runs under its session's own id.
        return { ptyId: asPtyId(id), cwd: '/fixture/work-a', label: 'work-a', provider: 'opencode', sessionId: id }
      })
    })
    await ready()
    await userEvent.click(plusOf('work-a'))
    await userEvent.click(page.getByTestId('context-menu-new-session-opencode'))
    await expect.element(page.getByTestId('terminal-session')).toBeVisible()
    await expect.element(page.getByTestId('view-terminal')).toHaveAttribute('data-active', 'true')
    expect(document.querySelectorAll('[data-testid="session-tab"]')).toHaveLength(1)
  })

  it('an agent whose terminal has its session from the start opens a chat instead, where new sessions open in the chat', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true, newSessionsInChat: true } }, (f) => { arrangeProviders(f, { opencode: { enabled: true, readiness: 'ready' } }) })
    await ready()
    await userEvent.click(plusOf('work-a'))
    await userEvent.click(page.getByTestId('context-menu-new-session-opencode'))
    await expect.element(page.getByTestId('view-transcript')).toHaveAttribute('data-active', 'true')
    // The keyboard is in the message box: nothing is clicked first.
    await expect.element(page.getByTestId('composer-input')).toHaveFocus()
    await userEvent.keyboard('Hello there{Enter}')
    await until(() => fake.callsTo('chatSend').length === 1)
    expect(document.querySelector('[data-testid="terminal-session"]')).toBeNull()
    expect(document.querySelectorAll('[data-testid="session-tab"]')).toHaveLength(1)
  })

  it.each([
    { agent: 'Claude', other: 'Antigravity', others: 'antigravity' as const },
    { agent: 'Antigravity', other: 'Claude', others: 'claude' as const },
  ])('a new $agent terminal does not take the session $other just made in the same folder', async ({ agent, others }) => {
    const { fake } = await renderApp({}, withProviders({}, {}))
    fake.override('newSessionInProject', async () => ({
      ptyId: asPtyId('new:1'), cwd: '/fixture/work-a', label: 'work-a', provider: agent === 'Claude' ? 'claude' : 'antigravity', sessionId: null,
    }))
    await ready()
    await userEvent.click(plusOf('work-a'))
    await userEvent.click(page.getByRole('menuitem', { name: `New ${agent} session here` }))
    await until(() => document.querySelector('[data-testid="session-tab"]') !== null)
    fake.state.sessions.push({ sessionId: OTHERS, title: 'Made by the other agent', projectPath: '/fixture/work-a', provider: others })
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
