import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi, type UiWidth } from './review'

const WIDTHS: UiWidth[] = [620, 1000]

async function openDiagnostics(): Promise<void> {
  const { fake } = await renderApp()
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-diagnostics'))
  await until(() => document.querySelector('[data-testid="heap-snapshot-save"]') !== null)
}

/** Scrolls the section so the element's bottom edge is in view; runs again after every resize and theme change. */
async function reveal(testId: string): Promise<void> {
  page.getByTestId(testId).element().scrollIntoView({ block: 'end' })
  await Promise.resolve()
}

describe('UI: Settings → Diagnostics', () => {
  it('the log and the heap snapshot button', async () => {
    await openDiagnostics()
    await reviewUi('settings diagnostics', { widths: WIDTHS, open: () => reveal('heap-snapshot-save') })
  })

  it('heap snapshots saved: where they went', async () => {
    await openDiagnostics()
    await userEvent.click(page.getByTestId('heap-snapshot-save'))
    await until(() => document.querySelector('[data-testid="heap-snapshot-saved"]') !== null)
    await reviewUi('settings diagnostics heap saved', { widths: WIDTHS, open: () => reveal('heap-snapshot-saved') })
  })
})
