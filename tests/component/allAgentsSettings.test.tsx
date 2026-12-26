/** Settings → Agents: the page for all of them, what one agent chooses for itself, and which the start menus offer. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ProviderId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { agentSection } from '../../src/renderer/state/agentSection'
import type { FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { must } from './must'
import { AGY_OFF, AGY_ON, arrangeProviders, providersState, UNAVAILABLE, type Changes } from './providersKit'
import { renderApp } from './renderApp'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const text = (testId: string): string => q(testId)?.textContent ?? ''
const optionsOf = (testId: string): string[] => [...document.querySelectorAll<HTMLOptionElement>(`[data-testid="${testId}"] option`)].map((o) => o.text)
const isDisabled = (testId: string): boolean => (must(q(testId)) as HTMLInputElement).disabled
const goTo = (section: string): Promise<void> => userEvent.click(page.getByTestId(`settings-nav-${section}`))

async function open(section: string, changes: Changes = { antigravity: AGY_ON }, settings: Partial<FakeApiary['state']['settings']> = {}): Promise<FakeApiary> {
  const { fake } = await renderApp({ settings }, (f) => { arrangeProviders(f, changes, settings.defaultProvider) })
  fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  await goTo(section)
  return fake
}

describe('Settings → Agents → All agents', () => {
  it('lists every agent and how it is; one that is not available has no page', async () => {
    await open('providers', { antigravity: AGY_ON, codex: UNAVAILABLE })
    await expect.poll(() => text('agent-state-antigravity')).toBe('Ready, 1.6.3')
    expect(text('agent-state-codex')).toBe('Not available in this version')
    expect(q('agent-open-codex')).toBeNull()
    expect(q('settings-nav-provider-codex')).toBeNull()
    expect(q('agent-row-codex')?.querySelector('.provider-preview')).toBeNull()
    expect(text('agent-list')).toContain('Themes, pets, summaries and residents use Claude')
  })

  it('says how to bring one that is too old up to date: by its command, or the way it was installed', async () => {
    await open('providers', { antigravity: { enabled: true, readiness: 'too-old', version: '1.5.20' }, codex: { enabled: true, readiness: 'too-old', version: '0.179.0' } })
    await expect.poll(() => text('agent-state-antigravity')).toBe('1.5.20 is too old: run agy update in a terminal, then check again')
    expect(text('agent-state-codex')).toBe('0.179.0 is too old: update it the way you installed it, then check again')
  })

  it('looks for the programs of the agents that are on as it opens, and only those', async () => {
    const fake = await open('providers', { antigravity: AGY_OFF })
    await expect.poll(() => fake.callsTo('providersProbe')).toEqual([['claude']])
    await expect.poll(() => text('agent-state-claude')).toBe('Ready')
    expect(text('agent-state-antigravity')).toBe('Off')
  })

  it('leads to an agent’s own page', async () => {
    await open('providers')
    await userEvent.click(page.getByTestId('agent-open-antigravity'))
    await expect.element(page.getByTestId('provider-switch-antigravity')).toBeVisible()
    expect(q('settings-nav-provider-antigravity')?.dataset.active).toBe('true')
  })

  it('with one agent available there is no default to pick, and nothing to hide from the menus', async () => {
    await open('providers', { antigravity: { enabled: false, readiness: 'not-available' }, codex: UNAVAILABLE, opencode: UNAVAILABLE })
    await expect.element(page.getByTestId('agent-list')).toBeVisible()
    expect(q('provider-default')).toBeNull()
    await goTo('provider-claude')
    await expect.element(page.getByTestId('provider-path-claude')).toBeVisible()
    expect(q('provider-startMenus-claude')).toBeNull()
  })

  it('the default agent saves at once, and is one the start menus offer', async () => {
    const fake = await open('providers')
    await userEvent.selectOptions(page.getByTestId('provider-default'), 'antigravity')
    await expect.poll(() => fake.state.settings.defaultProvider).toBe('antigravity')
    await goTo('provider-claude')
    await userEvent.click(page.getByTestId('provider-startMenus-claude'))
    await goTo('providers')
    await expect.poll(() => optionsOf('provider-default')).toEqual(['Antigravity'])
  })

  it('a link to the old Accounts section opens the page of the agent that has accounts', async () => {
    await renderApp({ statusBar: [{
      pluginId: 'claude-usage', id: 'usage', icon: 'gauge', text: 'Sign in again', title: '', tone: 'normal', detail: [],
      action: { kind: 'settings', section: 'accounts' },
    }] })
    await userEvent.click(page.getByTestId('status-item-claude-usage-usage'))
    await expect.element(page.getByTestId('account-main')).toBeVisible()
    expect(q('settings-nav-provider-claude')?.dataset.active).toBe('true')
  })
})

describe('Settings → Agents → Show in start menus', () => {
  it('hiding the default moves it to one still offered, and says so', async () => {
    const fake = await open('provider-claude')
    await userEvent.click(page.getByTestId('provider-startMenus-claude'))
    await expect.poll(() => fake.state.settings.providerOptions).toEqual({ claude: { showInStartMenus: false } })
    expect(fake.state.settings.defaultProvider).toBe('antigravity')
    await expect.poll(() => text('provider-block-claude')).toContain('New sessions now use Antigravity.')
  })

  it('the last one they offer cannot be hidden, with the reason; showing another frees it', async () => {
    await open('provider-antigravity', { antigravity: AGY_ON }, { defaultProvider: 'antigravity', providerOptions: { claude: { showInStartMenus: false } } })
    expect(isDisabled('provider-startMenus-antigravity')).toBe(true)
    expect(text('provider-block-antigravity')).toContain('It is the only agent they show, so it cannot be hidden.')
    await goTo('provider-claude')
    await userEvent.click(page.getByTestId('provider-startMenus-claude'))
    await goTo('provider-antigravity')
    await expect.poll(() => isDisabled('provider-startMenus-antigravity')).toBe(false)
  })

  it('switching off the only other one shown leaves the hidden one as the default, and says so', async () => {
    const fake = await open('provider-antigravity', { antigravity: AGY_ON }, { defaultProvider: 'antigravity', providerOptions: { claude: { showInStartMenus: false } } })
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await expect.poll(() => fake.state.settings.defaultProvider).toBe('claude')
    expect(text('provider-block-antigravity')).toContain('New sessions now use Claude.')
  })
})

describe('Settings → Agents → what one agent chooses for itself', () => {
  it('names what it takes over from All agents, as that is now', async () => {
    await open('provider-antigravity', { antigravity: AGY_ON }, { transcriptChat: true, newSessionsInChat: true })
    expect(optionsOf('provider-openAs-antigravity')).toEqual(['Same as All agents (Chat)', 'Chat', 'Terminal'])
    await goTo('providers')
    await userEvent.click(page.getByTestId('setting-transcript-chat'))
    await goTo('provider-antigravity')
    await expect.poll(() => optionsOf('provider-openAs-antigravity')[0]).toBe('Same as All agents (Terminal)')
  })

  it('saves at once for that agent only, and goes back to All agents', async () => {
    const fake = await open('provider-antigravity', { antigravity: AGY_ON }, { transcriptChat: true, newSessionsInChat: true })
    await userEvent.selectOptions(page.getByTestId('provider-openAs-antigravity'), 'Terminal')
    await expect.poll(() => fake.state.settings.providerOptions).toEqual({ antigravity: { openAs: 'terminal' } })
    expect(fake.state.settings.transcriptChat).toBe(true)
    // A session that runs in its terminal has no chat to open on.
    expect(isDisabled('provider-newInChat-antigravity')).toBe(true)
    await userEvent.selectOptions(page.getByTestId('provider-openAs-antigravity'), 'Same as All agents (Chat)')
    await expect.poll(() => fake.state.settings.providerOptions.antigravity ?? {}).toEqual({})
    expect(isDisabled('provider-newInChat-antigravity')).toBe(false)
  })

  it('every agent says where its new sessions open', async () => {
    await open('provider-opencode', { opencode: { enabled: true, readiness: 'ready' } }, { transcriptChat: true, newSessionsInChat: true })
    expect(optionsOf('provider-newInChat-opencode')).toEqual(['Same as All agents (Chat)', 'Chat', 'Terminal'])
  })

  it('offers a choice only while the agent can do it now', async () => {
    const fake = await open('provider-antigravity')
    await expect.element(page.getByTestId('provider-openAs-antigravity')).toBeVisible()
    fake.emit('providersChanged', providersState({ antigravity: { ...AGY_ON, capabilities: { ...PROVIDERS.antigravity.capabilities, terminal: null } } }))
    await until(() => q('provider-openAs-antigravity') === null)
    expect(q('provider-path-antigravity')).not.toBeNull()
  })
})

describe('settings search: the agents’ own settings', () => {
  const results = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-testid^="settings-result-"]')].map((r) => r.dataset.testid ?? '')
  const search = async (query: string): Promise<void> => {
    await userEvent.fill(page.getByTestId('settings-search'), query)
    await until(() => q('settings-results') !== null)
  }

  it.each(['claude', 'antigravity'] as const satisfies ProviderId[])('%s finds what its page shows, by name', async (id) => {
    await open('general')
    await search(id)
    for (const row of [`use-${id}`, `${id}-program`, `${id}-start-menus`, `${id}-openAs`]) expect(results()).toContain(`settings-result-${row}`)
    expect(text(`settings-nav-count-${agentSection(id)}`)).not.toBe('')
  })

  it('leaves out the choices of an agent that is off, and an agent that has no page', async () => {
    await open('general', { antigravity: AGY_OFF, codex: UNAVAILABLE })
    await search('antigravity')
    expect(results()).toContain('settings-result-use-antigravity')
    expect(results()).not.toContain('settings-result-antigravity-program')
    await search('codex')
    // Where it is said that this version has none.
    expect(results()).toEqual(['settings-result-providers'])
  })

  it('a choice made in a result is the one its page makes', async () => {
    const fake = await open('general')
    await search('antigravity start menus')
    await userEvent.click(page.getByTestId('provider-startMenus-antigravity'))
    await expect.poll(() => fake.state.settings.providerOptions).toEqual({ antigravity: { showInStartMenus: false } })
  })
})
