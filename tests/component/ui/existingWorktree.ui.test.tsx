import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi } from './review'

function plusOf(label: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === label)
    ?.closest<HTMLElement>('.project-row-wrap')
  const button = row?.querySelector<HTMLElement>('[data-testid="new-session-button"]')
  if (button === null || button === undefined) throw new Error(`no "+" on ${label}`)
  return button
}

/** "+" on a git folder: the menu with "Open existing worktree…", the list, and the name step's offer to open a taken name. */
describe('UI: opening an existing worktree', () => {
  it('the menu, the list of unlisted worktrees, and a taken name', async () => {
    await renderApp({
      worktrees: {
        '/fixture/repo-c': [
          { path: '/fixture/repo-c.worktrees/1.0.13', branch: 'dev/1.0.13' },
          { path: '/fixture/repo-c.worktrees/3278-core-trim-oversized-state-dump', branch: '3278-core-trim-oversized-state-dump' },
          { path: '/fixture/repo-c.worktrees/review', branch: null },
        ],
      },
    })
    await userEvent.click(plusOf('repo-c'))
    await reviewUi('plus menu with open existing worktree')
    await userEvent.click(page.getByTestId('context-menu-open-worktree'))
    await until(() => document.querySelectorAll('[data-testid="existing-worktree-row"]').length === 3)
    await reviewUi('open existing worktree list')
    await userEvent.click(page.getByTestId('existing-worktree-back'))
    await userEvent.type(page.getByTestId('new-worktree-name'), '1.0.13')
    await until(() => document.querySelector('[data-testid="new-worktree-open-same"]') !== null)
    await reviewUi('new worktree name taken by an existing worktree')
  })
})
