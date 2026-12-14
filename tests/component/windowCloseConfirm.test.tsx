import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'

const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="window-close-dialog"]')
const byTestId = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  if (el === null) throw new Error(`no ${id}`)
  return el
}

describe('closing a window with tabs', () => {
  it('asks first, with the tab count; Cancel keeps the window and Enter out of habit cancels', async () => {
    const { fake } = await renderApp()
    fake.emit('windowCloseRequested', 3)
    await until(() => dialog() !== null)
    expect(dialog()!.textContent).toContain('Close this window and its 3 tabs?')
    expect(dialog()!.textContent).toContain('File → Reopen Closed Window')
    expect(document.activeElement).toBe(byTestId('window-close-cancel'))
    await userEvent.keyboard('{Enter}')
    await until(() => dialog() === null)
    expect(fake.state.windowCloseConfirms).toBe(0)
  })

  it('Close window closes it and leaves the setting on', async () => {
    const { fake } = await renderApp()
    fake.emit('windowCloseRequested', 2)
    await until(() => dialog() !== null)
    await userEvent.click(byTestId('window-close-confirm'))
    await until(() => fake.state.windowCloseConfirms === 1)
    expect(dialog()).toBeNull()
    expect(fake.state.settings.confirmCloseWindowWithTabs).toBe(true)
  })

  it('Don\'t ask again turns the setting off before the window closes', async () => {
    const { fake } = await renderApp()
    fake.emit('windowCloseRequested', 2)
    await until(() => dialog() !== null)
    await userEvent.click(byTestId('window-close-dont-ask'))
    await userEvent.click(byTestId('window-close-confirm'))
    await until(() => fake.state.windowCloseConfirms === 1)
    expect(fake.state.settings.confirmCloseWindowWithTabs).toBe(false)
  })

  it('Settings → General has the switch, saved as soon as it is clicked', async () => {
    const { fake } = await renderApp()
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-nav-general"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-general'))
    await until(() => document.querySelector('[data-testid="setting-confirm-close-window"]') !== null)
    const box = (): HTMLInputElement => byTestId('setting-confirm-close-window') as HTMLInputElement
    expect(box().checked).toBe(true)
    await userEvent.click(box())
    await until(() => !fake.state.settings.confirmCloseWindowWithTabs)
    expect(box().checked).toBe(false)
    await userEvent.click(page.getByTestId('settings-cancel'))
    expect(fake.state.settings.confirmCloseWindowWithTabs).toBe(false)
  })
})
