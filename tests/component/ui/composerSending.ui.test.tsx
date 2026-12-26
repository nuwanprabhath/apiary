import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { sidebarSession, until } from '../helpers'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

const box = (): HTMLTextAreaElement | null => document.querySelector('[data-testid="composer-input"]')

describe('UI: a message on its way while its terminal starts', () => {
  it('back on its tab', async () => {
    const { fake } = await renderApp()
    fake.override('resume', () => new Promise(() => {}))
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.fill(page.getByTestId('composer-input'), 'Please carry on with the CSV exporter')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(sidebarSession(STD.switcher.title))
    await until(() => box()?.value === '')
    await userEvent.click(sidebarSession(STD.csv.title))
    await until(() => box()?.disabled === true)
    await reviewUi('composer sending after a tab switch')
  })
})
