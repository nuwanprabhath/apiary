import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { nextFrames, until } from '../helpers'
import { reviewUi } from './review'

/** Settings → Updates: the two switches for sessions carrying on after an update, at their defaults. */

const scrollToResumeSwitches = async (): Promise<void> => {
  document.querySelector('[data-testid="setting-update-resume-interrupted"]')?.scrollIntoView({ block: 'center' })
  await nextFrames(1)
}

describe('UI: Settings → Updates', () => {
  it('the resume-after-update switches, at their defaults', async () => {
    const { fake } = await renderApp()
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-updates'))
    await until(() => document.querySelector('[data-testid="setting-update-resume-after-crash"]') !== null)
    await reviewUi('settings updates, resume after an update', { open: scrollToResumeSwitches })
  })
})
