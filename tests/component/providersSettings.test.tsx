import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { PROVIDER_CAPABILITIES, type ProvidersState } from '@shared/domain/provider'
import { renderApp } from './renderApp'
import { until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { AGY_OFF, AGY_ON, arrangeProviders, providersState, type Changes } from './providersKit'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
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

async function openProviders(changes: Changes = { antigravity: AGY_ON }, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const fake = await openSettings((f) => { arrangeProviders(f, changes); arrange?.(f) })
  await openSection('providers', 'providers-section')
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

describe('Settings → Providers', () => {
  it('nothing is offered while a provider is not released', async () => {
    await openSettings((f) => { arrangeProviders(f, { antigravity: { enabled: false, readiness: 'not-available' } }) })
    await until(() => q('settings-nav-general') !== null)
    expect(q('settings-nav-providers')).toBeNull()
    await userEvent.fill(page.getByTestId('settings-search'), 'antigravity')
    await expect.element(page.getByTestId('settings-pane')).not.toHaveTextContent('New sessions use')
  })

  it('a provider that is not available has a disabled switch and its reason', async () => {
    await openProviders()
    const codex = q('provider-switch-codex')
    expect(codex instanceof HTMLInputElement && codex.disabled).toBe(true)
    expect(text('provider-state-codex')).toBe('Not available in this version')
    expect(text('provider-state-antigravity')).toBe('Ready, 1.6.3')
  })

  it('says who receives the text, that usage is asked for, and how terminals start', async () => {
    await openProviders({ antigravity: AGY_OFF })
    const block = text('provider-block-antigravity')
    expect(block).toContain('What you type to it goes to Google')
    expect(block).toContain('asks it for your usage every few minutes')
    expect(block).toContain('New terminals start in the mode set in agy, which may run commands without asking. Chats here ask first.')
    expect(text('providers-section')).toContain('Themes, pets, summaries and residents use Claude.')
  })

  it('switching a provider on saves at once and looks for its program', async () => {
    const fake = await openProviders({ antigravity: AGY_OFF })
    probing(fake, async () => providersState({ antigravity: { enabled: true, readiness: 'not-found' } }))
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await expect.poll(() => fake.state.settings.providers.antigravity.enabled).toBe(true)
    await expect.poll(() => text('provider-state-antigravity')).toBe('Not found')
  })

  it('a program that is not found says so: Check looks at the path just typed', async () => {
    const fake = await openProviders()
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
    const fake = await openProviders()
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

  it('a path that is not absolute is refused with words, and not saved', async () => {
    const fake = await openProviders()
    await userEvent.fill(page.getByTestId('provider-path-antigravity'), 'agy')
    await userEvent.click(page.getByTestId('provider-check-antigravity'))
    await until(() => text('provider-block-antigravity').includes('Use the full path, starting with /'))
    expect(text('provider-state-antigravity')).toBe('Not checked')
    expect(fake.state.settings.providers.antigravity.binary).toBeNull()
  })

  it('signed out names the command to run, as code and without markup left in the words', async () => {
    await openProviders({ antigravity: { enabled: true, readiness: 'signed-out' } })
    await expect.poll(() => text('provider-state-antigravity')).toBe('Signed out: run agy in a terminal')
    expect(document.querySelector('[data-testid="provider-state-antigravity"] code')?.textContent).toBe('agy')
  })

  it('turning off the default provider sets the default to Claude and says so', async () => {
    const fake = await openProviders({ antigravity: AGY_ON }, (f) => {
      f.state.settings.providers = { ...f.state.settings.providers, antigravity: { enabled: true, binary: null, defaultModel: null } }
      f.state.settings.defaultProvider = 'antigravity'
    })
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await until(() => fake.state.settings.defaultProvider === 'claude')
    expect(fake.state.settings.providers.antigravity.enabled).toBe(false)
    expect(text('providers-section')).toContain('New sessions now use Claude')
  })

  it('the default provider and model save at once, without Save', async () => {
    const models = [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '', efforts: [] }]
    const fake = await openProviders({ antigravity: { ...AGY_ON, models } })
    await userEvent.selectOptions(page.getByTestId('provider-default'), 'antigravity')
    await expect.poll(() => fake.state.settings.defaultProvider).toBe('antigravity')
    await userEvent.selectOptions(page.getByTestId('provider-model-antigravity'), 'gemini-3-pro')
    await expect.poll(() => fake.state.settings.providers.antigravity.defaultModel).toBe('gemini-3-pro')
  })

  it('accounts and the usage meter are linked only where the provider has them', async () => {
    const fake = await openProviders()
    expect(q('provider-accounts-claude')).not.toBeNull()
    expect(q('provider-accounts-antigravity')).toBeNull()
    expect(q('provider-meter-claude')).not.toBeNull()
    expect(q('provider-meter-antigravity')).not.toBeNull()
    fake.emit('providersChanged', providersState({
      antigravity: AGY_ON,
      claude: { capabilities: { ...PROVIDER_CAPABILITIES.claude, accounts: { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false } } },
    }))
    await until(() => q('provider-accounts-claude') === null)
    expect(q('provider-meter-claude')).toBeNull()
    await openSection('accounts', 'accounts-section')
    expect(q('account-add')).toBeNull()
    expect(q('account-token-main')).toBeNull()
    await openSection('general', 'setting-hide-tool-call-io')
    expect(q('setting-auto-continue')).toBeNull()
  })
})

describe('the helpers’ consent and the journals', () => {
  async function openPrivacy(changes: Changes, sessions = false): Promise<FakeApiary> {
    const fake = await openSettings((f) => {
      arrangeProviders(f, changes)
    })
    if (sessions) {
      const projects = await fake.tree()
      const first = projects[0]?.sessions[0]
      if (first === undefined) throw new Error('no session to hand to Antigravity')
      first.provider = 'antigravity'
      fake.override('tree', async () => projects)
      fake.emit('treeChanged', { sessions: null })
    }
    await openSection('privacy', 'privacy-section')
    return fake
  }

  it('show nothing while Antigravity is off and has no sessions', async () => {
    await openPrivacy({ antigravity: AGY_OFF })
    expect(q('privacy-row-helpersReadAntigravity')).toBeNull()
    await userEvent.click(page.getByTestId('privacy-purge'))
    await until(() => q('privacy-purge-dialog') !== null)
    expect(q('privacy-purge-providerJournals')).toBeNull()
  })

  it('show once Antigravity has sessions, even when off, and erasing says lost messages go for good', async () => {
    const fake = await openPrivacy({ antigravity: AGY_OFF }, true)
    await until(() => q('privacy-row-helpersReadAntigravity') !== null)
    await userEvent.click(page.getByTestId('privacy-purge'))
    await until(() => q('privacy-purge-providerJournals') !== null)
    const box = q('privacy-purge-providerJournals')
    expect(box instanceof HTMLInputElement && box.checked).toBe(false)
    expect(box?.closest('label')?.textContent).toContain('Messages Antigravity has lost are gone for good')
    await userEvent.click(page.getByTestId('privacy-purge-providerJournals'))
    await userEvent.click(page.getByTestId('privacy-purge-confirm'))
    await until(() => fake.callsTo('privacyPurge').length === 1)
    expect(fake.callsTo('privacyPurge')[0]?.[0]).toMatchObject({ providerJournals: true })
  })

  it('show once Antigravity is on', async () => {
    await openPrivacy({ antigravity: AGY_ON })
    await expect.element(page.getByTestId('privacy-row-helpersReadAntigravity')).toBeVisible()
  })
})
