/** Which agent a session belongs to, on tabs, rows, the header and the tab's menus (plan 8.2). */
import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { FIXTURE_SESSIONS } from '../fakeApiary'
import { renderApp } from '../renderApp'
import { clickRowAction, sidebarSession, until } from '../helpers'
import { must } from '../must'
import { withProviders } from '../providerFixtures'
import { reviewUi } from './review'

const LONG = 'Fix the CSV export so that quoted commas and newlines survive a round trip through the importer'
const opts = { sessions: FIXTURE_SESSIONS.map((s) => (s.sessionId === STD.switcher.id ? { ...s, title: LONG } : s)) }
const tags = { antigravity: [STD.switcher.id], continuedFrom: { [STD.switcher.id]: STD.csv.id } }

async function open(title: string): Promise<void> {
  await userEvent.click(sidebarSession(title))
  await userEvent.hover(page.getByTestId('session-title'))
}

async function arranged(): Promise<void> {
  await renderApp(opts, withProviders(opts, tags))
  await open(STD.csv.title)
  await open(STD.repoRoot.title)
  await open(STD.worktree.title)
  await open(LONG)
  await until(() => document.querySelector('[data-testid="session-link-back"]') !== null)
}

const close = (): Promise<void> => userEvent.keyboard('{Escape}')

describe('UI: the agent of a session', () => {
  it("tabs, rows and a switched session's header", async () => {
    await arranged()
    await reviewUi('agent tabs and header')
  })

  it('the header of the session it was switched from', async () => {
    await arranged()
    await userEvent.click(page.getByTestId('session-link-back'))
    await until(() => document.querySelector('[data-testid="session-link-forward"]') !== null)
    await reviewUi('agent header links forward')
  })

  it('the tab list', async () => {
    await arranged()
    const menu = (): Element | null => document.querySelector('[data-testid="tab-list-menu"]')
    await reviewUi('agent tab list', {
      // The button hides in a pane too narrow for it, where there is nothing to open.
      open: async () => {
        const button = document.querySelector<HTMLElement>('[data-testid="session-tab-list"]')
        if (button === null || button.offsetParent === null || menu() !== null) return
        await userEvent.click(page.getByTestId('session-tab-list'))
        await until(() => menu() !== null)
      },
      close: async () => {
        if (menu() === null) return
        await close()
        await until(() => menu() === null)
      },
      within: () => document.querySelector('[data-testid="session-card"]'),
    })
  })

  it('the delete and running-elsewhere dialogs of another agent', async () => {
    const live = { sessions: opts.sessions.map((s) => (s.sessionId === STD.switcher.id ? { ...s, isLive: true } : s)) }
    await renderApp(live, withProviders(live, tags))
    await open(LONG)
    await userEvent.click(page.getByTestId('resume-button'))
    await until(() => document.querySelector('[data-testid="conflict-dialog"]') !== null)
    await reviewUi('agent conflict dialog')
    await userEvent.click(page.getByTestId('conflict-cancel'))
    await clickRowAction(LONG, 'delete-session-button')
    await until(() => document.querySelector('[data-testid="delete-session-dialog"]') !== null)
    await reviewUi('agent delete dialog')
  })

  it('the delete dialog while its agent runs somewhere and does not say what it has open', async () => {
    const { fake } = await renderApp(opts, withProviders(opts, tags))
    fake.state.unnamedPrograms.add('antigravity')
    await clickRowAction(LONG, 'delete-session-button')
    await until(() => document.querySelector('[data-testid="delete-session-may-be-open"]') !== null)
    await reviewUi('agent delete dialog may be open')
  })

  it('the question where Apiary cannot tell whether the session runs elsewhere', async () => {
    const { fake } = await renderApp(opts, withProviders(opts, tags))
    fake.state.notChecked = 'This computer has no "ps" command, so Apiary cannot check whether Antigravity has this conversation open outside Apiary.'
    await clickRowAction(LONG, 'delete-session-button')
    await userEvent.click(page.getByTestId('delete-session-confirm'))
    await until(() => document.querySelector('[data-testid="not-checked-dialog"]') !== null)
    await reviewUi('agent remove without checking')
  })

  it('the import list', async () => {
    const { fake } = await renderApp(opts, withProviders(opts, tags))
    await until(() => document.querySelector('.provider-badge') !== null)
    fake.emit('openImportDialog')
    await until(() => document.querySelector('.import-row .provider-badge') !== null)
    await reviewUi('agent import dialog')
  })

  it("a tab's menu", async () => {
    await arranged()
    await reviewUi('agent tab menu', {
      open: async () => {
        const tab = must([...document.querySelectorAll<HTMLElement>('[data-testid="session-tab"]')]
          .find((t) => t.textContent.includes(STD.csv.title)))
        await userEvent.click(tab.querySelector('[role="tab"]') ?? tab, { button: 'right' })
        await until(() => document.querySelector('[role="menu"]') !== null)
      },
      close,
    })
  })
})
