import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import type { FakeApiary } from './fakeApiary'
import { until } from './helpers'

/**
 * Opens Settings the way the app really does: a main-process event, not a prop. `fake.emit` runs
 * synchronously, outside any React event handler, so the dialog is not yet in the DOM the instant
 * this call returns — waited for directly rather than through `expect.element`, whose first
 * (failing) poll here trips a pretty-format recursion bug when asked to print a locator that
 * resolved to nothing.
 */
async function openSettings(fake: FakeApiary): Promise<void> {
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
}

describe('settings', () => {
  it('settings are organised into sections, and the section you pick is the one you see', async () => {
    const { fake } = await renderApp()
    await openSettings(fake)
    // Sessions first, since that is what the app is for.
    await expect.element(page.getByTestId('settings-pane')).toMatchTextContent('Automatically import all sessions')
    expect(page.getByTestId('setting-hide-tool-call-io').elements()).toHaveLength(0)

    await userEvent.click(page.getByTestId('settings-nav-providers'))
    await expect.element(page.getByTestId('setting-hide-tool-call-io')).toBeVisible()
    await expect.element(page.getByTestId('settings-pane')).not.toMatchTextContent('Automatically import all sessions')
  })

  it('the proofing language offers "system" and the dictionaries this machine has', async () => {
    const { fake } = await renderApp()
    await openSettings(fake)
    await userEvent.click(page.getByTestId('settings-nav-general'))
    await until(() => document.querySelectorAll('[data-testid="proofing-language-select"] option').length > 1)
    const values = [...document.querySelectorAll<HTMLOptionElement>('[data-testid="proofing-language-select"] option')]
      .map((option) => option.value)
    expect(values).toEqual(['system', 'de-DE', 'en-GB', 'en-US', 'es-ES', 'fr-FR'])
    await expect.element(page.getByTestId('proofing-language-select')).toHaveValue('system')
  })

  it('saving a changed proofing language applies it to the spellchecker', async () => {
    const { fake } = await renderApp()
    await openSettings(fake)
    await userEvent.click(page.getByTestId('settings-nav-general'))
    await until(() => document.querySelectorAll('[data-testid="proofing-language-select"] option').length > 1)
    await userEvent.selectOptions(page.getByTestId('proofing-language-select'), 'fr-FR')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => document.querySelector('[data-testid="settings-dialog"]') === null)
    expect(fake.callsTo('spellingSetLanguage')).toEqual([['fr-FR']])
    expect(fake.callsTo('settingsSet').at(-1)?.[0]).toMatchObject({ proofingLanguage: 'fr-FR' })
  })

  it('saving with the proofing language unchanged leaves the spellchecker alone', async () => {
    const { fake } = await renderApp()
    await openSettings(fake)
    await userEvent.click(page.getByTestId('settings-nav-general'))
    await until(() => document.querySelectorAll('[data-testid="proofing-language-select"] option').length > 1)
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => document.querySelector('[data-testid="settings-dialog"]') === null)
    expect(fake.callsTo('spellingSetLanguage')).toEqual([])
  })

  it('Escape closes the settings dialog', async () => {
    const { fake } = await renderApp()
    await openSettings(fake)
    await userEvent.keyboard('{Escape}')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') === null)
    expect(document.querySelector('[data-testid="settings-dialog"]')).toBeNull()
  })

  it('with auto-import on, the import dialog says so instead of offering an empty choice', async () => {
    const { fake } = await renderApp({ imported: 'none' })
    await openSettings(fake)
    await userEvent.click(page.getByTestId('setting-auto-import-all'))
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => document.querySelector('[data-testid="settings-dialog"]') === null)

    fake.emit('openImportDialog')
    await until(() => document.querySelector('[data-testid="import-dialog"]') !== null)
    await expect.element(page.getByTestId('import-auto-notice')).toBeVisible()
    await expect.element(page.getByTestId('import-auto-notice')).toMatchTextContent(/Settings/i)
  })

  it('the periodic check is off unless it is switched on, and its interval only then appears', async () => {
    const { fake } = await renderApp()
    await openSettings(fake)
    // Off by default: a scan shells out to git once per project, so it is not free.
    await expect.element(page.getByTestId('setting-auto-import-interval-enabled')).not.toBeChecked()
    expect(page.getByTestId('setting-auto-import-interval').elements()).toHaveLength(0)

    await userEvent.click(page.getByTestId('setting-auto-import-interval-enabled'))
    await expect.element(page.getByTestId('setting-auto-import-interval')).toBeVisible()
  })

  it('the prompt-shortening setting shows what it will actually do', async () => {
    // "Keep the last N folders" is a rule whose effect on a real path is not obvious — and the
    // default of two shortened a worktree path so little that the setting looked broken. The
    // example is the fix: the difference between one folder and two is visible rather than argued.
    const { fake } = await renderApp()
    await openSettings(fake)
    await userEvent.click(page.getByTestId('settings-nav-terminal'))
    // Shortening only matters with the path shown at all: the minimal prompt (on by default)
    // removes it, and disables this control while it does.
    await expect.element(page.getByTestId('setting-terminal-shorten-path')).toBeDisabled()
    // Shortening starts checked already (the fake's default settings, like the app's own), so
    // unchecking the minimal prompt alone is enough to reveal it — no need to also click it.
    await userEvent.click(page.getByTestId('setting-terminal-minimal-prompt'))
    await expect.element(page.getByTestId('setting-terminal-shorten-path')).toBeChecked()
    await until(() => document.querySelector('[data-testid="setting-terminal-path-segments"]') !== null)

    const preview = page.getByTestId('terminal-path-preview')
    await userEvent.fill(page.getByTestId('setting-terminal-path-segments'), '1')
    await expect.element(preview).toMatchTextContent('~/.../pipeline-issues')

    await userEvent.fill(page.getByTestId('setting-terminal-path-segments'), '2')
    await expect.element(preview).toMatchTextContent('~/.../paratoo-fdcp.worktrees/pipeline-issues')
  })

  describe('a plugin\'s own settings', () => {
    // As main reports the GitLab merge-request plugin: one field it declares, on by default.
    const GITLAB_MR = {
      id: 'gitlab-mr', name: 'GitLab merge request', description: null, enabled: true, values: {},
      fields: [{ kind: 'string' as const, key: 'targetBranch', label: 'Target branch for new merge requests', default: '' }],
    }
    const openPlugins = async (): Promise<void> => {
      const { fake } = await renderApp({ plugins: [GITLAB_MR] })
      await openSettings(fake)
      await userEvent.click(page.getByTestId('settings-nav-plugins'))
    }

    it('are drawn from what it declares, under the plugin itself', async () => {
      await openPlugins()
      // Everything about this section is generic: the field exists because the plugin declared it.
      const block = page.getByTestId('plugin-gitlab-mr')
      await expect.element(block).toMatchTextContent('GitLab merge request')
      await expect.element(block.getByTestId('plugin-setting-gitlab-mr-targetBranch')).toBeVisible()
    })

    it('are hidden while the plugin is off', async () => {
      await openPlugins()
      await expect.element(page.getByTestId('plugin-setting-gitlab-mr-targetBranch')).toBeVisible()
      await userEvent.click(page.getByTestId('setting-plugin-gitlab-mr'))
      await until(() => document.querySelector('[data-testid="plugin-setting-gitlab-mr-targetBranch"]') === null)
      expect(page.getByTestId('plugin-setting-gitlab-mr-targetBranch').elements()).toHaveLength(0)
    })
  })
})
