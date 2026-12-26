import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { AGY_OFF, arrangeProviders, providersState } from '../providersKit'
import type { FakeApiary } from '../fakeApiary'
import { reviewUi, type UiWidth } from './review'

const WIDTHS: UiWidth[] = [620, 1000]

async function openSettings(options: Parameters<typeof renderApp>[0] = {}, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp(options, arrange)
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-pane"] .empty') === null
    && document.querySelector('[data-testid="settings-dialog"]') !== null)
  return fake
}

async function search(text: string): Promise<void> {
  await userEvent.fill(page.getByTestId('settings-search'), text)
  await until(() => document.querySelector('[data-testid="settings-results"]') !== null)
}

describe('UI: Settings search', () => {
  it('empty: the field above the sections', async () => {
    await openSettings()
    await reviewUi('settings search empty', { widths: WIDTHS })
  })

  it('typing: matches grouped under their sections, words marked', async () => {
    await openSettings()
    await userEvent.fill(page.getByTestId('settings-search'), 'session')
    await until(() => document.querySelector('[data-testid="settings-results"]') !== null)
    await reviewUi('settings search results', { widths: WIDTHS })
  })

  it('no matches', async () => {
    await openSettings()
    await userEvent.fill(page.getByTestId('settings-search'), 'zzzxq')
    await until(() => document.querySelector('[data-testid="settings-no-results"]') !== null)
    await reviewUi('settings search none', { widths: WIDTHS })
  })

  it('a result opened: the setting marked in its section', async () => {
    await openSettings()
    await userEvent.fill(page.getByTestId('settings-search'), 'proofing')
    await userEvent.keyboard('{Enter}')
    await until(() => document.querySelector('[data-found="true"]') !== null)
    await reviewUi('settings search opened', { widths: WIDTHS })
  })

  it('results with controls: switches with numbers, a disabled one, buttons', async () => {
    await openSettings({ settings: { autoImportIntervalMinutes: 15, hideOldSessionsEnabled: true, transcriptChat: false } })
    await search('session')
    await reviewUi('settings search controls', { widths: WIDTHS })
    await search('now')
    await reviewUi('settings search buttons', { widths: WIDTHS })
  })

  it('results with controls: selects, a slider and the log limits', async () => {
    await openSettings({ settings: { diagnosticsEnabled: true } })
    await search('effect')
    await reviewUi('settings search theme options', { widths: WIDTHS })
    await search('diagnostics')
    await userEvent.click(page.getByTestId('heap-snapshot-save'))
    await until(() => document.querySelector('[data-testid="heap-snapshot-saved"]') !== null)
    await reviewUi('settings search diagnostics', { widths: WIDTHS })
  })

  it('results with controls: a plugin\'s fields', async () => {
    await openSettings({ plugins: [{
      id: 'gitlab-mr', name: 'GitLab merge requests', description: 'Shows the merge request of the branch a session is on.', enabled: true, values: {}, fields: [
        { key: 'targetBranch', kind: 'string', label: 'Target branch', help: 'The branch a new merge request goes to.', default: 'main', placeholder: 'main' },
        { key: 'poll', kind: 'number', label: 'Check every', help: 'Minutes between checks.', default: 5, min: 1, max: 60 },
        { key: 'drafts', kind: 'boolean', label: 'Show drafts', help: 'Drafts are listed too.', default: true },
      ] }] })
    await search('gitlab merge requests')
    await reviewUi('settings search plugin', { widths: WIDTHS })
  })

  it('results with controls: Antigravity switched on, its program not found', async () => {
    const fake = await openSettings({}, (f) => { arrangeProviders(f, { antigravity: AGY_OFF }) })
    fake.override('providersProbe', async () => {
      const state = providersState({ antigravity: { enabled: true, readiness: 'not-found' } })
      fake.emit('providersChanged', state)
      return state
    })
    await search('antigravity')
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await until(() => document.querySelector('.settings-result-note')?.textContent === 'Not found')
    await reviewUi('settings search antigravity', { widths: WIDTHS })
  })

  it('results by keyboard: the ring goes round the whole row', async () => {
    await openSettings()
    await search('beta')
    const focusRow = async (): Promise<void> => {
      document.querySelector<HTMLElement>('[data-testid="settings-search"]')?.focus()
      while (document.activeElement?.getAttribute('data-testid') !== 'settings-result-update-prerelease') await userEvent.keyboard('{Tab}')
    }
    await reviewUi('settings search focus', { widths: WIDTHS, open: focusRow })
  })
})
