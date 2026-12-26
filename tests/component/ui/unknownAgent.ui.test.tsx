/** A session of an agent this Apiary does not know: its pane, its rows, its menu and its removal. */
import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { FIXTURE_SESSIONS } from '../fakeApiary'
import { clickRowAction, sidebarSession, until } from '../helpers'
import { renderApp } from '../renderApp'
import { withUnknownAgent } from '../unknownAgent'
import { reviewUi } from './review'

const LONG = 'Fix the CSV export so that quoted commas and newlines survive a round trip through the importer'
const opts = { sessions: FIXTURE_SESSIONS.map((s) => (s.sessionId === STD.csv.id ? { ...s, title: LONG } : s)) }
const shown = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null

async function open(): Promise<void> {
  await renderApp(opts, withUnknownAgent(opts, [STD.csv.id]))
  await userEvent.click(sidebarSession(STD.switcher.title))
  await userEvent.click(sidebarSession(LONG))
  await userEvent.hover(page.getByTestId('session-title'))
  await until(() => shown('unknown-agent-note'))
}

describe('UI: a session of an unknown agent', () => {
  it('its pane, tab and rows', async () => {
    await open()
    await reviewUi('unknown agent pane')
  })

  it('its tab menu', async () => {
    await open()
    const tab = page.getByRole('tab', { selected: true })
    await reviewUi('unknown agent tab menu', {
      open: async () => {
        await userEvent.click(tab, { button: 'right' })
        await until(() => shown('tab-menu'))
      },
      close: async () => {
        await userEvent.keyboard('{Escape}')
        await until(() => !shown('tab-menu'))
      },
    })
  })

  it('removing it', async () => {
    await open()
    await clickRowAction(LONG, 'delete-session-button')
    await until(() => shown('delete-session-dialog'))
    await reviewUi('unknown agent removal')
  })
})
