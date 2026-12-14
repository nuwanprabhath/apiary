import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi } from './review'

/** Closing a window with tabs asks first, and Settings → General has the switch. */
describe('UI: closing a window with tabs', () => {
  it('the question before a window with four tabs closes', async () => {
    const { fake } = await renderApp()
    fake.emit('windowCloseRequested', 4)
    await until(() => document.querySelector('[data-testid="window-close-dialog"]') !== null)
    await reviewUi('window close question', { widths: [620, 900] })
    await userEvent.click(page.getByTestId('window-close-dont-ask'))
    await reviewUi('window close question, do not ask again ticked', { widths: [900] })
  })

  it('the switch in Settings → General', async () => {
    const { fake } = await renderApp()
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-nav-general"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-general'))
    await until(() => document.querySelector('[data-testid="setting-confirm-close-window"]') !== null)
    await reviewUi('ask before closing a window setting', {
      widths: [620, 900],
      open: async () => { document.querySelector('[data-testid="setting-confirm-close-window"]')?.scrollIntoView({ block: 'center' }); await Promise.resolve() },
    })
  })
})
