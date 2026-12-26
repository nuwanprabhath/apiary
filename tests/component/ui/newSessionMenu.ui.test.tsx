/** The "+" menus and the worktree dialog once a second agent is switched on (plan 8.1). */
import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { must } from '../must'
import { twoProviders, withProviders } from '../providerFixtures'
import { reviewUi } from './review'

const there = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null

/** The "+" of a git folder row (repo-c in the fixture). */
function plusOfRepoC(): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('.project-row-wrap')]
    .find((r) => r.querySelector('.project-label')?.textContent === 'repo-c')
  return must(row?.querySelector<HTMLElement>('[data-testid="new-session-button"]'))
}

async function openFolderMenu(): Promise<void> {
  await userEvent.click(plusOfRepoC())
  await until(() => there('new-in-folder-menu'))
}

const started = (): Promise<void> => until(() => document.querySelector('.provider-badge') !== null)

describe('UI: starting a session with an agent', () => {
  for (const [name, readiness] of [['ready', 'ready'], ['not signed in', 'signed-out']] as const) {
    it(`a folder's menu, the other agent ${name}`, async () => {
      await renderApp({}, withProviders({}, {}, twoProviders({ readiness })))
      await started()
      await reviewUi(`new session folder menu ${name}`, {
        open: openFolderMenu,
        close: () => userEvent.keyboard('{Escape}'),
      })
    })

    it(`the worktree dialog, the other agent ${name}`, async () => {
      await renderApp({}, withProviders({}, {}, twoProviders({ readiness })))
      await started()
      await openFolderMenu()
      await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
      await userEvent.fill(page.getByTestId('new-worktree-name'), 'species-list-with-a-longer-folder-name')
      await reviewUi(`new session worktree dialog ${name}`)
    })
  }

  it("a group's menu", async () => {
    const opts = { library: { groups: [{ id: 'g1', name: 'Work' }], groupAssignments: { '/fixture/work-a': 'g1' } } }
    await renderApp(opts, withProviders(opts, {}))
    await started()
    await reviewUi('new session group menu', {
      open: async () => {
        await userEvent.click(page.getByTestId('group-new-session-button'))
        await until(() => there('new-in-group-menu'))
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
  })
})
