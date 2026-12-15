import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi } from './review'

/** Settings → General: "Start Apiary when I log in". */

async function openGeneral(options: Parameters<typeof renderApp>[0] = {}): Promise<ReturnType<typeof renderApp>> {
  const rendered = renderApp(options)
  const { fake } = await rendered
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-general'))
  await until(() => document.querySelector('[data-testid="setting-open-at-login"]') !== null)
  return rendered
}

const scrollToIt = async (): Promise<void> => {
  document.querySelector('[data-testid="setting-open-at-login"]')?.scrollIntoView({ block: 'center' })
  await Promise.resolve()
}

describe('UI: start at login', () => {
  it('in an installed Apiary the checkbox saves at once', async () => {
    const { fake } = await openGeneral()
    const box = document.querySelector<HTMLInputElement>('[data-testid="setting-open-at-login"]')
    await until(() => box?.disabled === false)
    await reviewUi('start at login, installed', { widths: [620, 900], open: scrollToIt })
    await userEvent.click(page.getByTestId('setting-open-at-login'))
    await until(() => fake.callsTo('settingsSet').some((c) => (c[0] as { openAtLogin?: boolean }).openAtLogin === true))
    expect(box?.checked).toBe(true)
  })

  it('in a dev run it is off and says why', async () => {
    await openGeneral({ update: { capability: { kind: 'unsupported', reason: 'Dev run.' } } })
    await until(() => document.querySelector<HTMLInputElement>('[data-testid="setting-open-at-login"]')?.disabled === true)
    expect(document.body.textContent).toContain('Only in an installed Apiary.')
    await reviewUi('start at login, dev run', { widths: [620, 900], open: scrollToIt })
  })
})
