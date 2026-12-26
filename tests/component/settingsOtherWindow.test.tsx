/** Settings saved in one window, seen from another that is open at the same time. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { AppSettingsPayload } from '@shared/api'
import type { FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { must } from './must'
import { renderApp } from './renderApp'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const box = (testId: string): HTMLInputElement => must(q(testId)) as HTMLInputElement

/** What main does when another window saves. */
const savedElsewhere = (change: Partial<AppSettingsPayload>): Promise<void> => window.apiary.settingsSet(change as AppSettingsPayload)

async function openSidebarSettings(settings: Partial<AppSettingsPayload>): Promise<FakeApiary> {
  const { fake } = await renderApp({ settings })
  fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-sidebar'))
  await until(() => q('setting-reveal-active') !== null)
  return fake
}

describe('settings saved in another window', () => {
  it('hold here at once', async () => {
    await renderApp({ settings: { hideOldSessionsEnabled: false, hideOldSessionsDays: 7 } })
    // The fixture's sessions were last used weeks ago.
    const listed = (): number => document.querySelectorAll('[data-testid="session-item"]').length
    await until(() => listed() > 0)
    await savedElsewhere({ hideOldSessionsEnabled: true })
    await until(() => listed() === 0)
    expect(listed()).toBe(0)
  })

  it('show in an open Settings, which keeps what was changed here, and Save puts neither back', async () => {
    const fake = await openSidebarSettings({ revealActiveInSidebar: true, hideOldSessionsEnabled: false })
    await userEvent.click(page.getByTestId('setting-reveal-active'))
    await savedElsewhere({ hideOldSessionsEnabled: true })
    await until(() => box('setting-hide-old-enabled').checked)
    expect(box('setting-reveal-active').checked).toBe(false)
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings).toMatchObject({ revealActiveInSidebar: false, hideOldSessionsEnabled: true })
  })

  it('do not replace the same setting changed here and not saved yet', async () => {
    const fake = await openSidebarSettings({ hideOldSessionsEnabled: true, hideOldSessionsDays: 30, recentSectionEnabled: false })
    await userEvent.fill(page.getByTestId('setting-hide-old-days'), '45')
    await savedElsewhere({ hideOldSessionsDays: 60, recentSectionEnabled: true })
    await until(() => box('setting-recent-enabled').checked)
    expect(box('setting-hide-old-days').value).toBe('45')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings).toMatchObject({ hideOldSessionsDays: 45, recentSectionEnabled: true })
  })
})
