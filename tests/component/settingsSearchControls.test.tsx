import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asAccountId } from '@shared/domain/ids'
import { MAIN_ACCOUNT_ID } from '@shared/domain/accounts'
import { SETTINGS } from '@shared/settings/schema'
import { SEARCH_ENTRIES, type SettingEntry } from '../../src/renderer/features/settings/settingsIndex'
import { asLinux } from './platform'
import { AGY_OFF, AGY_ON, arrangeProviders, providersState } from './providersKit'
import type { FakeApiary } from './fakeApiary'
import { nextFrames, until } from './helpers'
import { must } from './must'
import { renderApp } from './renderApp'

const q = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`)
const box = (id: string): HTMLInputElement => must(q(id)) as HTMLInputElement
const queryText = (): string => (page.getByTestId('settings-search').element() as HTMLInputElement).value
/** The result's row: the button that goes there and the control beside it. */
const row = (id: string): HTMLElement => must(must(q(`settings-result-${id}`)).closest<HTMLElement>('.settings-result'))

async function openSettings(options: Parameters<typeof renderApp>[0] = {}, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp(options, arrange)
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-pane"] .empty') === null && q('settings-dialog') !== null)
  return fake
}

async function search(text: string, result: string): Promise<void> {
  await userEvent.fill(page.getByTestId('settings-search'), text)
  await until(() => q(`settings-result-${result}`) !== null)
}

describe('settings search: changing a setting from its result', () => {
  it('a switch changes the draft, keeps the search and its focus, and Save stores it', async () => {
    const fake = await openSettings({ settings: { updateAllowPrerelease: false } })
    await search('beta', 'update-prerelease')
    await userEvent.click(page.getByTestId('setting-update-prerelease'))
    expect(box('setting-update-prerelease').checked).toBe(true)
    expect(queryText()).toBe('beta')
    expect(document.activeElement).toBe(q('setting-update-prerelease'))
    expect(fake.state.settings.updateAllowPrerelease).toBe(false)
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings.updateAllowPrerelease).toBe(true)
  })

  it('Cancel drops it', async () => {
    const fake = await openSettings({ settings: { updateAllowPrerelease: false } })
    await search('beta', 'update-prerelease')
    await userEvent.click(page.getByTestId('setting-update-prerelease'))
    await userEvent.click(page.getByTestId('settings-cancel'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings.updateAllowPrerelease).toBe(false)
  })

  it('the section shows what the result changed', async () => {
    await openSettings({ settings: { updateAllowPrerelease: false } })
    await search('beta', 'update-prerelease')
    await userEvent.click(page.getByTestId('setting-update-prerelease'))
    await userEvent.click(page.getByTestId('settings-result-update-prerelease'))
    await until(() => q('settings-results') === null)
    expect(box('setting-update-prerelease').checked).toBe(true)
  })

  it('a setting its section saves at once is stored at once', async () => {
    const fake = await openSettings({ settings: { confirmCloseWindowWithTabs: true } })
    await search('reopen', 'confirm-close-window')
    await userEvent.click(page.getByTestId('setting-confirm-close-window'))
    await expect.poll(() => fake.state.settings.confirmCloseWindowWithTabs).toBe(false)
    await search('reduced', 'motion')
    await userEvent.selectOptions(page.getByTestId('setting-motion'), 'reduced')
    await expect.poll(() => fake.state.settings.motion).toBe('reduced')
    expect(queryText()).toBe('reduced')
  })

  it('one that needs another setting is disabled until that one is on', async () => {
    await openSettings({ settings: { transcriptChat: false, newSessionsInChat: false } })
    await search('chat', 'new-sessions-in-chat')
    expect(box('setting-new-sessions-in-chat').disabled).toBe(true)
    await userEvent.click(page.getByTestId('setting-transcript-chat'))
    expect(box('setting-new-sessions-in-chat').disabled).toBe(false)
  })

  it('a switch with a number shows the number while it is on', async () => {
    const fake = await openSettings({ settings: { autoImportIntervalMinutes: null } })
    await search('minutes', 'auto-import-interval')
    expect(q('setting-auto-import-interval')).toBeNull()
    await userEvent.click(page.getByTestId('setting-auto-import-interval-enabled'))
    await userEvent.fill(page.getByTestId('setting-auto-import-interval'), '15')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings.autoImportIntervalMinutes).toBe(15)
  })

  it('Check now asks, says what came back, and does not lose the keyboard’s place', async () => {
    let answer = (): void => undefined
    await openSettings({}, (f) => {
      f.override('updateCheck', () => new Promise((resolve) => { answer = () => { resolve(f.state.update) } }))
    })
    await search('check now', 'update-check-now')
    must(q('update-check-now')).focus()
    await userEvent.keyboard('{Enter}')
    await until(() => q('update-check-now')?.textContent === 'Checking…')
    await nextFrames(3)
    answer()
    await until(() => row('update-check-now').querySelector('[role="status"]') !== null)
    expect(document.activeElement).toBe(q('update-check-now'))
    expect(q('settings-results')).not.toBeNull()
  })

  it('a plugin’s switch and its fields, the fields only while it is on', async () => {
    const fake = await openSettings({}, (f) => {
      f.state.plugins = [{
        id: 'gitlab-mr', name: 'GitLab merge requests', description: null, enabled: true, values: {},
        fields: [{ kind: 'string', key: 'targetBranch', label: 'Target branch', default: '' }],
      }]
    })
    await search('gitlab merge', 'plugin-gitlab-mr-targetBranch')
    await userEvent.fill(page.getByTestId('plugin-setting-gitlab-mr-targetBranch'), 'develop')
    await userEvent.click(page.getByTestId('setting-plugin-gitlab-mr'))
    expect(q('plugin-setting-gitlab-mr-targetBranch')).toBeNull()
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings.plugins['gitlab-mr']).toBe(false)
    expect(fake.state.settings.pluginSettings['gitlab-mr']?.targetBranch).toBe('develop')
  })

  it('Use Antigravity saves at once, looks for its program, and says what it found', async () => {
    const fake = await openSettings({}, (f) => { arrangeProviders(f, { antigravity: AGY_OFF }) })
    fake.override('providersProbe', async () => {
      const state = providersState({ antigravity: { enabled: true, readiness: 'not-found' } })
      fake.emit('providersChanged', state)
      return state
    })
    await search('antigravity', 'use-antigravity')
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await expect.poll(() => fake.state.settings.providers.antigravity.enabled).toBe(true)
    await until(() => row('use-antigravity').querySelector('[role="status"]')?.textContent === 'Not found')
    expect(queryText()).toBe('antigravity')
    const words = must(q('settings-result-use-antigravity')).getBoundingClientRect()
    const note = must(row('use-antigravity').querySelector('[role="status"]')).getBoundingClientRect()
    expect(note.top).toBeGreaterThanOrEqual(words.bottom - 1)
  })
})

describe('settings search: the rest of the row', () => {
  it('goes to the setting wherever it is clicked beside the control', async () => {
    await openSettings()
    await search('beta', 'update-prerelease')
    const at = row('update-prerelease').getBoundingClientRect()
    const under = must(document.elementFromPoint(at.right - 4, at.bottom - 4))
    expect(under).toBe(q('settings-result-update-prerelease'))
    await userEvent.click(row('update-prerelease'), { position: { x: at.width - 4, y: at.height - 4 } })
    await until(() => q('settings-results') === null)
    expect(page.getByTestId('settings-nav-updates').element().dataset.active).toBe('true')
  })

  it('is a button of its own: Tab goes from it to the control, Enter goes there, Space on the control changes it', async () => {
    await openSettings({ settings: { updateAllowPrerelease: false } })
    await search('beta', 'update-prerelease')
    expect(document.querySelector('.settings-result button :is(input, select, button)')).toBeNull()
    must(q('settings-result-update-prerelease')).focus()
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(q('setting-update-prerelease'))
    await userEvent.keyboard(' ')
    expect(box('setting-update-prerelease').checked).toBe(true)
    expect(q('settings-results')).not.toBeNull()
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}{Enter}')
    await until(() => q('settings-results') === null)
  })

  it('has its control on the line of its label', async () => {
    await openSettings()
    await search('beta', 'update-prerelease')
    const middle = (el: Element): number => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }
    // The label's box has space above its words and none below, so its line is measured by the words.
    const words = document.createRange()
    words.selectNodeContents(must(row('update-prerelease').querySelector('.settings-label')))
    const line = words.getBoundingClientRect()
    expect(Math.abs(middle(box('setting-update-prerelease')) - (line.top + line.height / 2))).toBeLessThan(2)
  })

  it('is all there is for a whole area', async () => {
    await openSettings()
    await search('hatch', 'pets-hatch')
    expect(row('pets-hatch').querySelectorAll('button, input, select')).toHaveLength(1)
  })
})

/** One boolean, and nothing else but the numbers that go with it. */
function isOneSwitch(entry: SettingEntry): boolean {
  const defaults = (entry.keys ?? []).map((k) => SETTINGS[k].default)
  return defaults.filter((d) => typeof d === 'boolean').length === 1 && defaults.every((d) => typeof d === 'boolean' || typeof d === 'number')
}

describe('settings search: every on/off setting', () => {
  it('has its switch in its result, named by the setting', async () => {
    asLinux()
    await openSettings({}, (fake) => {
      arrangeProviders(fake, { antigravity: AGY_ON })
      fake.state.accounts = {
        accounts: [
          { id: MAIN_ACCOUNT_ID, label: 'Main', email: null, isMain: true, signIn: null },
          { id: asAccountId('work'), label: 'Work', email: null, isMain: false, signIn: null },
        ],
        defaultId: MAIN_ACCOUNT_ID,
      }
    })
    const entries = SEARCH_ENTRIES.filter(isOneSwitch)
    expect(entries.length).toBeGreaterThan(15)
    const without: string[] = []
    for (const entry of entries) {
      await search(entry.label, entry.id)
      const toggle = row(entry.id).querySelector('input[type="checkbox"], [role="switch"]')
      if (toggle?.getAttribute('aria-label') !== entry.label) without.push(entry.id)
    }
    expect(without, 'give the entry a `control`').toEqual([])
  })
})
