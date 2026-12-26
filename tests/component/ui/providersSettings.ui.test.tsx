import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import type { FakeApiary } from '../fakeApiary'
import { AGY_OFF, AGY_ON, arrangeProviders, type Changes } from '../providersKit'
import { reviewUi } from './review'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)

const MODELS = [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '', efforts: [] }]
const LONG_PATH = '/Users/someone/Library/Application Support/Antigravity/installed/versions/1.6.3/bin/agy'

async function open(section: string, changes: Changes, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => { arrangeProviders(f, changes); arrange?.(f) })
  fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  await userEvent.click(page.getByTestId(`settings-nav-${section}`))
  await until(() => q(`${section}-section`) !== null)
  return fake
}

/** Puts `testId` at the top of the pane, so the part under the fold is in the screenshot too. */
const scrollTo = (testId: string): void => { q(testId)?.scrollIntoView({ block: 'start' }) }

describe('UI: Settings → Providers', () => {
  it('providers: Antigravity off', async () => {
    await open('providers', { antigravity: AGY_OFF })
    await reviewUi('providers off')
    scrollTo('provider-block-antigravity')
    await reviewUi('providers off lower')
  })

  it('providers: Antigravity ready, with a long path and models', async () => {
    await open('providers', { antigravity: { ...AGY_ON, models: MODELS } }, (f) => {
      f.state.settings.providers = { ...f.state.settings.providers, antigravity: { enabled: true, binary: LONG_PATH, defaultModel: 'gemini-3-pro' } }
    })
    await until(() => q('provider-state-antigravity')?.textContent === 'Ready, 1.6.3')
    scrollTo('provider-block-antigravity')
    await reviewUi('providers ready')
  })

  it('providers: signed out, and a path that is not absolute', async () => {
    await open('providers', { antigravity: { enabled: true, readiness: 'signed-out' } })
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), 'agy')
    await userEvent.click(page.getByTestId('provider-check-antigravity'))
    await until(() => q('provider-block-antigravity')?.textContent.includes('Use the full path') === true)
    scrollTo('provider-block-antigravity')
    await reviewUi('providers path error')
  })

  it('providers: signed out', async () => {
    await open('providers', { antigravity: { enabled: true, readiness: 'signed-out' } })
    await until(() => q('provider-state-antigravity')?.textContent.startsWith('Signed out') === true)
    scrollTo('provider-block-antigravity')
    await reviewUi('providers signed out')
  })

  it('providers: the program is not found', async () => {
    await open('providers', { antigravity: { enabled: true, readiness: 'not-found' } })
    await until(() => q('provider-state-antigravity')?.textContent === 'Not found')
    scrollTo('provider-block-antigravity')
    await reviewUi('providers not found')
  })

  it('providers: the default was turned off', async () => {
    await open('providers', { antigravity: AGY_ON }, (f) => {
      f.state.settings.providers = { ...f.state.settings.providers, antigravity: { enabled: true, binary: null, defaultModel: null } }
      f.state.settings.defaultProvider = 'antigravity'
    })
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await until(() => q('providers-section')?.textContent.includes('New sessions now use') === true)
    await reviewUi('providers default off')
  })

  it('privacy: the helpers’ consent, its dialog and the journals to erase', async () => {
    await open('privacy', { antigravity: AGY_ON })
    await until(() => q('privacy-row-helpersReadAntigravity') !== null)
    scrollTo('privacy-row-helpersReadAntigravity')
    await reviewUi('providers consent row')
    await userEvent.click(page.getByTestId('privacy-allow-helpersReadAntigravity'))
    await until(() => q('privacy-consent-dialog') !== null)
    await reviewUi('providers consent dialog')
    await userEvent.click(page.getByTestId('privacy-consent-cancel'))
    await userEvent.click(page.getByTestId('privacy-purge'))
    await until(() => q('privacy-purge-providerJournals') !== null)
    await reviewUi('providers erase journals')
  })
})
