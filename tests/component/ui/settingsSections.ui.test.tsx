import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { PluginInfoPayload } from '@shared/api'
import { renderApp } from '../renderApp'
import { nextFrames, until } from '../helpers'
import { AGY_ON, arrangeProviders } from '../providersKit'
import { listedSections } from '../settingsPages'
import { reviewUi } from './review'

const PLUGINS: PluginInfoPayload[] = [
  { id: 'gitlab-mr', name: 'GitLab merge requests', description: 'Shows the merge request of the branch a session is on.', enabled: true, values: {}, fields: [
    { key: 'targetBranch', kind: 'string', label: 'Target branch', help: 'The branch a new merge request goes to.', default: 'main', placeholder: 'main' },
    { key: 'poll', kind: 'number', label: 'Check every', help: 'Minutes between checks.', default: 5, min: 1, max: 60 },
    { key: 'drafts', kind: 'boolean', label: 'Show drafts', help: 'Drafts are listed too.', default: true },
  ] },
  { id: 'claude-usage', name: 'Claude usage', description: 'Your 5-hour and weekly limits, in the status bar.', enabled: false, values: {}, fields: [] },
]

/** Each section scrolled to its end, where a long one shows what the first screen does not. */
const toEnd = async (): Promise<void> => {
  const pane = document.querySelector('[data-testid="settings-pane"]')
  pane?.scrollTo({ top: pane.scrollHeight })
  await nextFrames(2)
}

describe('UI: every section of Settings', () => {
  for (const { id } of listedSections({ antigravity: AGY_ON })) {
    it(`settings section: ${id}`, async () => {
      const { fake } = await renderApp({ plugins: PLUGINS }, (f) => { arrangeProviders(f, { antigravity: AGY_ON }) })
      fake.emit('openSettingsDialog')
      await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
      await userEvent.click(page.getByTestId(`settings-nav-${id}`))
      await until(() => document.querySelector('[data-testid="settings-pane"] .settings-card') !== null)
      if (id === 'pets') {
        await userEvent.click(page.getByTestId('setting-pets-enabled'))
        await until(() => document.querySelector('[data-testid="pet-card"]') !== null)
      }
      if (id === 'residents') {
        await userEvent.click(page.getByTestId('resident-add-regent'))
        await until(() => document.querySelector('.resident-card') !== null)
      }
      await reviewUi(`settings ${id}`, { widths: [620, 1000], themes: ['default', 'paper'] })
      const pane = document.querySelector('[data-testid="settings-pane"]')
      if (pane !== null && pane.scrollHeight > pane.clientHeight) {
        await reviewUi(`settings ${id} end`, { widths: [620, 1000], themes: ['default'], open: toEnd })
      }
    })
  }

  it('settings themes: the Light choice of a daylight theme', async () => {
    const { fake } = await renderApp()
    await fake.themeApply('builtin:glass')
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
    await userEvent.click(page.getByTestId('settings-nav-themes'))
    await until(() => document.querySelector('[data-testid="theme-daylight"]') !== null)
    await reviewUi('settings themes light', {
      widths: [620, 1000], themes: ['glass'],
      open: async () => {
        document.querySelector('[data-testid="theme-daylight"]')?.scrollIntoView({ block: 'center' })
        await nextFrames(2)
      },
    })
  })
})
