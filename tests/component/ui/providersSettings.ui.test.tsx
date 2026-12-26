import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { PluginInfoPayload } from '@shared/api'
import type { ProviderInfo } from '@shared/domain/provider'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { renderApp } from '../renderApp'
import { nextFrames, until } from '../helpers'
import type { FakeApiary } from '../fakeApiary'
import { neverReadBy } from '../moreAgents'
import { AGY_OFF, AGY_ON, arrangeProviders, UNAVAILABLE, type Changes } from '../providersKit'
import { reviewUi, type UiWidth } from './review'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)

const MODELS = [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '', efforts: [] }]
const LONG_PATH = '/Users/someone/Library/Application Support/Antigravity/installed/versions/1.6.3/bin/agy'

async function open(section: string, changes: Changes, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => { arrangeProviders(f, changes); arrange?.(f) })
  fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  await userEvent.click(page.getByTestId(`settings-nav-${section}`))
  await until(() => document.querySelector('[data-testid="settings-pane"] .settings-card') !== null)
  return fake
}

/** With `testId` in view at every width, so the part under the fold is in the screenshot too. */
const at = (testId: string, block: ScrollLogicalPosition = 'start'): { open: () => Promise<void> } => ({
  open: async () => { q(testId)?.scrollIntoView({ block }); await nextFrames(2) },
})

const OTHER_WIDTHS = { widths: [620, 1000] as UiWidth[] }
const METER: PluginInfoPayload = {
  id: 'claude-usage', name: 'Claude usage', description: 'Your 5-hour and weekly limits, in the status bar.', enabled: true, values: {},
  fields: [{ key: 'refreshMinutes', kind: 'number', label: 'Refresh every (minutes)', help: 'How often the limits are asked for.', default: 5, min: 1, max: 60 }],
}

/** Saved choices that differ from a fresh install. */
const withSettings = (change: Partial<FakeApiary['state']['settings']>) => (f: FakeApiary): void => { Object.assign(f.state.settings, change) }

describe('UI: Settings → All agents', () => {
  it('all agents: one ready, one off, one not available', async () => {
    await open('providers', { antigravity: { enabled: false, readiness: 'off' }, codex: UNAVAILABLE })
    await until(() => q('agent-state-claude')?.textContent === 'Ready')
    await reviewUi('agents all')
    await reviewUi('agents all lower', at('agent-list'))
  })

  it('all agents: programs that need a look', async () => {
    await open('providers', {
      claude: { readiness: 'not-found' }, antigravity: { enabled: true, readiness: 'too-old', version: '1.5.20' },
      codex: { enabled: true, readiness: 'signed-out' },
    })
    await until(() => q('agent-state-claude')?.textContent === 'Not found')
    await reviewUi('agents all problems', { ...OTHER_WIDTHS, ...at('agent-list') })
  })
})

describe('UI: Settings → one agent', () => {
  it('agent: Claude ready, with everything its page can show', async () => {
    await open('provider-claude', { antigravity: AGY_ON }, (f) => { f.state.plugins = [METER] })
    await until(() => q('provider-state-claude')?.textContent === 'Ready')
    await reviewUi('agent claude')
    await reviewUi('agent claude sessions', at('provider-mode-claude', 'center'))
    await reviewUi('agent claude lower', at('accounts-section'))
  })

  it('agent: off', async () => {
    await open('provider-antigravity', { antigravity: AGY_OFF })
    await reviewUi('agent off')
  })

  it('agent: ready, with a long path, a model and choices of its own', async () => {
    await open('provider-antigravity', { antigravity: { ...AGY_ON, models: MODELS } }, withSettings({
      providers: { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: true, binary: LONG_PATH, defaultModel: 'gemini-3-pro' } },
      providerOptions: { antigravity: { openAs: 'terminal', autoContinue: false, defaultMode: 'plan' } },
    }))
    await until(() => q('provider-state-antigravity')?.textContent === 'Ready, 1.6.3')
    await reviewUi('agent ready')
    await reviewUi('agent ready lower', at('agent-helpers-read-antigravity'))
  })

  it('agent: the last one the start menus show', async () => {
    await open('provider-antigravity', { antigravity: AGY_ON }, withSettings({ defaultProvider: 'antigravity', providerOptions: { claude: { showInStartMenus: false } } }))
    await until(() => q('provider-block-antigravity')?.textContent.includes('only agent they show') === true)
    await reviewUi('agent last shown', { ...OTHER_WIDTHS, ...at('provider-startMenus-antigravity', 'center') })
  })

  it('agent: hidden from the start menus, which moved the default', async () => {
    await open('provider-claude', { antigravity: AGY_ON })
    await userEvent.click(page.getByTestId('provider-startMenus-claude'))
    await until(() => q('provider-block-claude')?.textContent.includes('New sessions now use') === true)
    await reviewUi('agent hidden', { ...OTHER_WIDTHS, ...at('provider-startMenus-claude', 'center') })
  })

  it('agent: a long path, then one that is refused', async () => {
    await open('provider-claude', { antigravity: AGY_OFF }, withSettings({
      providers: { ...DEFAULT_PROVIDER_PREFS, claude: { enabled: true, binary: LONG_PATH.replace('/bin/agy', '/bin/claude'), defaultModel: null } },
    }))
    await until(() => q('provider-state-claude')?.textContent === 'Ready')
    await reviewUi('agent claude path', OTHER_WIDTHS)
    await userEvent.fill(page.getByTestId('provider-path-claude'), 'claude')
    await userEvent.click(page.getByTestId('provider-check-claude'))
    await until(() => q('provider-block-claude')?.textContent.includes('Use the full path') === true)
    await reviewUi('agent path refused')
  })

  it('agent: Save pressed in another section comes back to a path it cannot use', async () => {
    await open('provider-antigravity', { antigravity: AGY_ON })
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), 'bin/agy')
    await userEvent.click(page.getByTestId('settings-nav-general'))
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('provider-block-antigravity')?.textContent.includes('Use the full path') === true)
    await reviewUi('agent path kept by save', OTHER_WIDTHS)
  })

  const STATES: Array<[string, Partial<ProviderInfo>, string]> = [
    ['signed out', { enabled: true, readiness: 'signed-out' }, 'Signed out'],
    ['not found', { enabled: true, readiness: 'not-found' }, 'Not found'],
    ['too old', { enabled: true, readiness: 'too-old', version: '1.5.20' }, '1.5.20 is too old'],
    ['checking', { enabled: true, readiness: 'checking' }, 'Checking'],
  ]
  for (const [name, state, says] of STATES) {
    it(`agent: ${name}`, async () => {
      await open('provider-antigravity', { antigravity: state })
      await until(() => q('provider-state-antigravity')?.textContent.startsWith(says) === true)
      await reviewUi(`agent ${name}`, OTHER_WIDTHS)
    })
  }

  it('agent: a preview that can be switched on', async () => {
    await open('provider-codex', { antigravity: AGY_ON, codex: { enabled: false } })
    await until(() => q('provider-block-codex')?.querySelector('.provider-preview') !== null)
    await reviewUi('agent preview', OTHER_WIDTHS)
  })

  it('agent: a preview with much to say before it is switched on', async () => {
    await open('provider-opencode', { antigravity: AGY_ON, opencode: { enabled: false } })
    await until(() => q('provider-block-opencode')?.querySelector('.provider-preview') !== null)
    await reviewUi('agent opencode', OTHER_WIDTHS)
  })

  it('agent: OpenCode switched on, with its models and modes', async () => {
    await open('provider-opencode', { opencode: { enabled: true, readiness: 'ready', version: '2.6.7', models: MODELS } })
    await until(() => q('provider-state-opencode')?.textContent === 'Ready, 2.6.7')
    await reviewUi('agent opencode ready', OTHER_WIDTHS)
    await reviewUi('agent opencode ready lower', { ...OTHER_WIDTHS, ...at('provider-mode-opencode', 'center') })
  })

  it('agent: a preview that is on, whose sessions the helpers never read', async () => {
    neverReadBy('codex')
    await open('provider-codex', { codex: { enabled: true, readiness: 'ready' } })
    await until(() => q('agent-helpers-read-codex') !== null)
    await reviewUi('agent helpers never', { ...OTHER_WIDTHS, ...at('agent-helpers-read-codex') })
  })

  it('agent: the default was turned off', async () => {
    await open('provider-antigravity', { antigravity: AGY_ON }, withSettings({ defaultProvider: 'antigravity' }))
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await until(() => q('provider-block-antigravity')?.textContent.includes('New sessions now use') === true)
    await reviewUi('agent default off', OTHER_WIDTHS)
  })
})

describe('UI: Settings → Privacy, the agents', () => {
  it('privacy: a row for each agent, and the clean-up that holds for all', async () => {
    await open('privacy', { antigravity: AGY_ON })
    await until(() => q('privacy-row-sessions-antigravity') !== null)
    await reviewUi('providers privacy rows', at('privacy-row-sessions-claude'))
  })

  it('privacy: the helpers’ consent, its dialog and the journals to erase', async () => {
    await open('privacy', { antigravity: AGY_ON })
    await until(() => q('privacy-row-helpersReadAntigravity') !== null)
    await reviewUi('providers consent row', at('privacy-row-helpersReadAntigravity'))
    await userEvent.click(page.getByTestId('privacy-allow-helpersReadAntigravity'))
    await until(() => q('privacy-consent-dialog') !== null)
    await reviewUi('providers consent dialog')
    await userEvent.click(page.getByTestId('privacy-consent-cancel'))
    await userEvent.click(page.getByTestId('privacy-purge'))
    await until(() => q('privacy-purge-providerJournals') !== null)
    await reviewUi('providers erase journals')
  })
})
