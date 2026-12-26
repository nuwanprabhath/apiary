import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { PluginInfoPayload } from '@shared/api'
import type { ProviderId } from '@shared/domain/ids'
import type { ProvidersState } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { renderApp } from './renderApp'
import { nextFrames, until } from './helpers'
import { stays } from '../fixtures/stays'
import { must } from './must'
import { agentSection } from '../../src/renderer/state/agentSection'
import type { FakeApiary } from './fakeApiary'
import { AGY_OFF, AGY_ON, arrangeProviders, providersState, type Changes } from './providersKit'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const METERS: PluginInfoPayload[] = [
  { id: 'claude-usage', name: 'Claude usage', description: 'Your limits, in the status bar.', enabled: true, values: {}, fields: [] },
  { id: 'gitlab-mr', name: 'GitLab merge requests', description: null, enabled: true, values: {}, fields: [] },
]
const text = (testId: string): string => q(testId)?.textContent ?? ''

async function openSettings(arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp({}, arrange)
  fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  return fake
}

async function openSection(id: string, marker: string): Promise<void> {
  await userEvent.click(page.getByTestId(`settings-nav-${id}`))
  await until(() => q(marker) !== null)
}

async function openAgent(id: ProviderId, changes: Changes = { antigravity: AGY_ON }, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const fake = await openSettings((f) => { arrangeProviders(f, changes); arrange?.(f) })
  await openSection(agentSection(id), `provider-block-${id}`)
  return fake
}

/** `providersProbe` answering what `answer` says for the path saved when it was asked. */
function probing(fake: FakeApiary, answer: (path: string | null) => Promise<ProvidersState>): void {
  fake.override('providersProbe', async () => {
    const state = await answer(fake.state.settings.providers.antigravity.binary)
    // As main: what a probe finds is announced to the windows too.
    fake.emit('providersChanged', state)
    return state
  })
}

describe('Settings → Agents → one agent', () => {
  it('says it is a preview, and what that means, until it has been tried; one that has been does not', async () => {
    const fake = await openAgent('codex', { antigravity: { enabled: true, readiness: 'checking' }, codex: { enabled: false, capabilities: PROVIDERS.antigravity.capabilities } })
    expect(q('provider-block-codex')?.querySelector('.provider-preview')?.textContent).toBe('Preview')
    expect(text('provider-block-codex')).toContain('not yet tried with the real program')
    await userEvent.click(page.getByTestId('provider-switch-codex'))
    await until(() => fake.state.settings.providers.codex.enabled)
    await openSection('provider-antigravity', 'provider-block-antigravity')
    expect(text('provider-state-antigravity')).toBe('Checking…')
    expect(q('provider-block-antigravity')?.querySelector('.provider-preview')).toBeNull()
  })

  it('one that is off shows its switch and what it is, and no choices', async () => {
    await openAgent('antigravity', { antigravity: AGY_OFF })
    expect(text('provider-state-antigravity')).toBe('Off')
    const controls = [...must(q('provider-block-antigravity')).querySelectorAll<HTMLElement>('input, select, button')].map((c) => c.dataset.testid)
    expect(controls).toEqual(['provider-switch-antigravity'])
  })

  it('says who receives the text, that usage is asked for, and how terminals start', async () => {
    await openAgent('antigravity', { antigravity: AGY_OFF })
    const block = text('provider-block-antigravity')
    expect(block).toContain('What you type to it goes to Google')
    expect(block).toContain('asks it for your usage every few minutes')
    expect(block).toContain('New terminals start in the mode set in agy, which may run commands without asking. Chats here ask first, unless another mode is chosen.')
  })

  it('switching a provider on saves at once and looks for its program', async () => {
    const fake = await openAgent('antigravity', { antigravity: AGY_OFF })
    probing(fake, async () => providersState({ antigravity: { enabled: true, readiness: 'not-found' } }))
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await expect.poll(() => fake.state.settings.providers.antigravity.enabled).toBe(true)
    await expect.poll(() => text('provider-state-antigravity')).toBe('Not found')
  })

  it('a program that is not found says so: Check looks at the path just typed', async () => {
    const fake = await openAgent('antigravity')
    const asked: Array<string | null> = []
    probing(fake, async (path) => {
      asked.push(path)
      return providersState({ antigravity: { ...AGY_ON, readiness: path === '/opt/nope' ? 'not-found' : 'ready' } })
    })
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), '/opt/nope')
    await userEvent.click(page.getByTestId('provider-check-antigravity'))
    await until(() => text('provider-state-antigravity') === 'Not found')
    expect(asked.at(-1)).toBe('/opt/nope')
    expect(fake.state.settings.providers.antigravity.binary).toBe('/opt/nope')
  })

  it('only the answer for the path on screen counts', async () => {
    const fake = await openAgent('antigravity')
    const held: Array<(s: ProvidersState) => void> = []
    probing(fake, (path) => (path === '/old'
      ? new Promise((resolve) => { held.push(resolve) })
      : Promise.resolve(providersState({ antigravity: AGY_ON }))))
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), '/old')
    await userEvent.click(page.getByTestId('provider-check-antigravity'))
    await until(() => held.length === 1)
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), '/new')
    await userEvent.click(page.getByTestId('provider-check-antigravity'))
    await until(() => text('provider-state-antigravity') === 'Ready, 1.6.3')
    const stale = providersState({ antigravity: { enabled: true, readiness: 'not-found' } })
    held[0]?.(stale)
    fake.emit('providersChanged', stale)
    await until(() => fake.state.settings.providers.antigravity.binary === '/new')
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    expect(text('provider-state-antigravity')).toBe('Ready, 1.6.3')
  })

  it('the path of claude is set as any other program\'s: checked, trimmed and saved at once', async () => {
    const fake = await openAgent('claude')
    await userEvent.fill(page.getByTestId('provider-path-claude'), 'claude')
    await userEvent.click(page.getByTestId('provider-check-claude'))
    await until(() => text('provider-block-claude').includes('Use the full path, starting with /'))
    expect(fake.state.settings.providers.claude.binary).toBeNull()
    await userEvent.fill(page.getByTestId('provider-path-claude'), ' /opt/claude ')
    await userEvent.click(page.getByTestId('provider-check-claude'))
    await expect.poll(() => fake.state.settings.providers.claude.binary).toBe('/opt/claude')
    await expect.poll(() => fake.callsTo('providersProbe').at(-1)).toEqual(['claude'])
  })

  it.each(['claude', 'antigravity'] as const)('Save pressed right after typing the path of %s keeps it, however slow main is', async (id) => {
    const fake = await openAgent(id)
    // What main held when it was asked, a while later: as a busy main answers.
    fake.override('settingsGet', async () => {
      const held = { ...fake.state.settings }
      await nextFrames(4)
      return held
    })
    await userEvent.fill(page.getByTestId(`provider-path-${id}`), '/opt/typed')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    await stays(() => fake.state.settings.providers[id].binary === '/opt/typed', 200, 'the typed path stays saved')
  })

  it.each(['claude', 'antigravity'] as const)('Save with a path of %s that cannot be used stays open and says why; Cancel asks first', async (id) => {
    const fake = await openAgent(id)
    await userEvent.fill(page.getByTestId(`provider-path-${id}`), 'bin/agent')
    // From another section too: Save goes back to the one that needs a look.
    await openSection('general', 'proofing-language-select')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => text(`provider-block-${id}`).includes('Use the full path, starting with /'))
    await expect.element(page.getByTestId(`provider-path-${id}`)).toHaveValue('bin/agent')
    await userEvent.click(page.getByTestId('settings-cancel'))
    await until(() => q('settings-discard-dialog') !== null)
    expect(fake.state.settings.providers[id].binary).toBeNull()
  })

  it('a path that is not absolute is refused with words, and not saved', async () => {
    const fake = await openAgent('antigravity')
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), 'agy')
    await userEvent.click(page.getByTestId('provider-check-antigravity'))
    await until(() => text('provider-block-antigravity').includes('Use the full path, starting with /'))
    expect(text('provider-state-antigravity')).toBe('Not checked')
    expect(fake.state.settings.providers.antigravity.binary).toBeNull()
    // The words are the field's, for a screen reader too.
    const field = must(q('provider-path-antigravity'))
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const said = (field.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '')
    expect(said[0]).toContain('Use the full path, starting with /')
    expect(said[1]).toContain('agy')
  })

  it('signed out names the command to run, as code and without markup left in the words', async () => {
    await openAgent('antigravity', { antigravity: { enabled: true, readiness: 'signed-out' } })
    await expect.poll(() => text('provider-state-antigravity')).toBe('Signed out: run agy in a terminal')
    expect(document.querySelector('[data-testid="provider-state-antigravity"] code')?.textContent).toBe('agy')
  })

  it('turning off the default provider sets the default to Claude and says so', async () => {
    const fake = await openAgent('antigravity', { antigravity: AGY_ON }, (f) => {
      f.state.settings.providers = { ...f.state.settings.providers, antigravity: { enabled: true, binary: null, defaultModel: null } }
      f.state.settings.defaultProvider = 'antigravity'
    })
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await until(() => fake.state.settings.defaultProvider === 'claude')
    expect(fake.state.settings.providers.antigravity.enabled).toBe(false)
    expect(text('provider-block-antigravity')).toContain('New sessions now use Claude')
  })

  it('the default model saves at once, without Save', async () => {
    const models = [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '', efforts: [] }]
    const fake = await openAgent('antigravity', { antigravity: { ...AGY_ON, models } })
    await userEvent.selectOptions(page.getByTestId('provider-model-antigravity'), 'gemini-3-pro')
    await expect.poll(() => fake.state.settings.providers.antigravity.defaultModel).toBe('gemini-3-pro')
  })

  it('the mode new chats start in is saved at once, offers only what the agent has now, and says what no choice means', async () => {
    const fake = await openAgent('claude')
    const offered = (): string[] => [...(q('provider-mode-claude') as HTMLSelectElement).options].map((o) => o.text)
    expect(offered()).toEqual(['Its own default', 'Auto', 'Manual', 'Edit automatically', 'Plan'])
    expect(text('provider-block-claude')).toContain('Its own default: Claude Code’s settings, else Auto.')
    await userEvent.selectOptions(page.getByTestId('provider-mode-claude'), 'plan')
    await expect.poll(() => fake.state.settings.providerOptions).toEqual({ claude: { defaultMode: 'plan' } })
    await userEvent.selectOptions(page.getByTestId('provider-mode-claude'), '')
    await expect.poll(() => fake.state.settings.providerOptions).toEqual({})

    const chat = must(PROVIDERS.claude.capabilities.chat)
    const having = (permissionModes: typeof chat.permissionModes) => providersState({ antigravity: AGY_ON, claude: { capabilities: { ...PROVIDERS.claude.capabilities, chat: { ...chat, permissionModes } } } })
    fake.emit('providersChanged', having(['manual', 'plan']))
    await until(() => offered().length === 3)
    expect(offered()).toEqual(['Its own default', 'Manual', 'Plan'])
    fake.emit('providersChanged', having([]))
    await until(() => q('provider-mode-claude') === null)
  })

  it('shows accounts, the usage meter and auto continue only while the agent has them', async () => {
    const fake = await openAgent('claude', { antigravity: AGY_ON }, (f) => { f.state.plugins = METERS })
    expect(q('accounts-section')).not.toBeNull()
    expect(q('setting-plugin-claude-usage')).not.toBeNull()
    expect(q('provider-autoContinue-claude')).not.toBeNull()
    fake.emit('providersChanged', providersState({
      antigravity: AGY_ON,
      claude: { capabilities: { ...PROVIDERS.claude.capabilities, accounts: { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false } } },
    }))
    await until(() => q('accounts-section') === null)
    expect(q('setting-plugin-claude-usage')).toBeNull()
    expect(q('provider-autoContinue-claude')).toBeNull()
    await openSection('provider-antigravity', 'provider-block-antigravity')
    expect(q('accounts-section')).toBeNull()
  })

  it('a usage meter is on its agent’s page and not in Plugins, and is saved with Save', async () => {
    const fake = await openAgent('claude', { antigravity: AGY_ON }, (f) => { f.state.plugins = METERS })
    await userEvent.click(page.getByTestId('setting-plugin-claude-usage'))
    await openSection('plugins', 'plugin-gitlab-mr')
    expect(q('plugin-claude-usage')).toBeNull()
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => q('settings-dialog') === null)
    expect(fake.state.settings.plugins['claude-usage']).toBe(false)
  })
})
