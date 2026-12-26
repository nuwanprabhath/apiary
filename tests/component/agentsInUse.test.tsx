/** Which agents the window names, what it lets a person do with their sessions, and by which name it speaks of them. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ProviderCapabilities } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { openAgentChat } from './agentWorld'
import type { FakeApiary } from './fakeApiary'
import { sidebarSession, until } from './helpers'
import { agentInfo, withAgents } from './moreAgents'
import { must } from './must'
import { AGY_OFF, arrangeProviders, UNAVAILABLE } from './providersKit'
import { renderApp } from './renderApp'

const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const badgesOf = (selector: string): (string | null)[] => all(`${selector} .provider-badge`).map((b) => b.getAttribute('aria-label'))
const menuItems = (): string[] => all('[role="menuitem"]').map((el) => el.textContent)
const rowOf = (title: string): Element => must(sidebarSession(title).element().closest('.session-row-wrap'))

/** Antigravity's sessions, listed from when it was on. */
const switchedOff = (...ids: string[]) => (fake: FakeApiary): void => {
  arrangeProviders(fake, { antigravity: AGY_OFF, codex: UNAVAILABLE, opencode: UNAVAILABLE })
  for (const s of fake.state.sessions) if (ids.includes(s.sessionId)) s.provider = 'antigravity'
}

/** What main reports once a program has said it can do less than its descriptor allows. */
const claudeCanOnly = (narrow: (can: ProviderCapabilities) => ProviderCapabilities) => (fake: FakeApiary): void => {
  arrangeProviders(fake, { claude: { capabilities: narrow(PROVIDERS.claude.capabilities) } })
}

describe('the agents in use', () => {
  it('sessions of an agent that is switched off keep their badge, though none is open', async () => {
    await renderApp({}, switchedOff(STD.switcher.id))
    await until(() => badgesOf('[data-testid="session-item"]').includes('Antigravity'))
    expect(badgesOf('[data-testid="session-item"]')).toContain('Claude')
  })

  it('one in a worktree under its repository counts too', async () => {
    await renderApp({}, switchedOff(STD.worktree.id))
    await until(() => badgesOf('[data-testid="session-item"]').length > 0)
    expect(badgesOf('[data-testid="session-item"]')).toContain('Claude')
  })

  it('an agent that is off and has no sessions here is not named', async () => {
    await renderApp({}, switchedOff())
    await expect.element(sidebarSession(STD.csv.title)).toBeVisible()
    expect(all('.provider-badge')).toEqual([])
  })
})

describe('what a session\'s agent can do now', () => {
  const lessThanDeclared = claudeCanOnly((can) => ({
    ...can,
    terminal: can.terminal === null ? null : { ...can.terminal, fork: false },
    chat: can.chat === null ? null : { ...can.chat, fork: false },
    sessions: { ...can.sessions, move: false, schedule: 'never' },
  }))

  it('decides the menus of its row and its tab', async () => {
    await renderApp({}, lessThanDeclared)
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.click(page.getByTestId('session-tab-label'), { button: 'right' })
    await until(() => menuItems().includes('Rename…'))
    expect(menuItems().filter((label) => /Fork|Schedule/.test(label))).toEqual([])
    await userEvent.keyboard('{Escape}')
    await until(() => menuItems().length === 0)
    await userEvent.click(sidebarSession(STD.csv.title), { button: 'right' })
    await until(() => menuItems().includes('Pin'))
    expect(menuItems().filter((label) => /Fork|Schedule/.test(label))).toEqual([])
  })

  it('decides whether a row can be dragged to another folder, and whether a held session can be forked', async () => {
    await renderApp({}, (fake) => {
      lessThanDeclared(fake)
      for (const s of fake.state.sessions) if (s.sessionId === STD.csv.id) s.isLive = true
    })
    await until(() => rowOf(STD.csv.title).getAttribute('draggable') === 'false')
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.click(page.getByTestId('resume-button'))
    await expect.element(page.getByTestId('conflict-dialog')).toBeVisible()
    expect(page.getByTestId('conflict-fork').query()).toBeNull()
  })
})

describe('a session whose agent is switched off', () => {
  const openOff = async (arrange: (fake: FakeApiary) => void = () => {}): Promise<FakeApiary> => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } }, (f) => { switchedOff(STD.csv.id)(f); arrange(f) })
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.hover(page.getByTestId('session-title'))
    await expect.element(page.getByTestId('agent-off-note')).toBeVisible()
    return fake
  }
  const settingsShown = (): Promise<void> => expect.element(page.getByTestId('provider-block-antigravity')).toBeVisible()

  it('can be read, and its button leads to where the agent is switched on; then it can be written to', async () => {
    const fake = await openOff()
    await expect.element(page.getByTestId('agent-off-note')).toMatchTextContent('Antigravity is switched off, so this chat can only be read.')
    await until(() => all('[data-testid="chat-user"]').length > 0)
    for (const start of ['composer-input', 'view-toggle', 'resume-button']) expect(page.getByTestId(start).query()).toBeNull()
    await userEvent.click(page.getByRole('button', { name: 'Switch on Antigravity…' }))
    await settingsShown()
    await userEvent.click(page.getByTestId('provider-switch-antigravity'))
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('composer-input')).toBeVisible()
    for (const call of ['resume', 'chatStart'] as const) expect(fake.callsTo(call)).toEqual([])
  })

  it('offers in its menus to switch it on or carry on with another agent, and nothing that starts it', async () => {
    await openOff()
    const starts = /Fork|Reload|Schedule|Account/
    await userEvent.click(page.getByTestId('session-tab-label'), { button: 'right' })
    await until(() => menuItems().includes('Switch on Antigravity…'))
    expect(menuItems()).toContain('Continue in Claude…')
    expect(menuItems().filter((label) => starts.test(label))).toEqual([])
    await userEvent.keyboard('{Escape}')
    await until(() => menuItems().length === 0)
    await userEvent.click(sidebarSession(STD.csv.title), { button: 'right' })
    await until(() => menuItems().includes('Switch on Antigravity…'))
    expect(menuItems().filter((label) => starts.test(label))).toEqual([])
    await userEvent.click(page.getByRole('menuitem', { name: 'Switch on Antigravity…' }))
    await settingsShown()
  })

  it('switched off while a reply is coming, it can still be stopped', async () => {
    const { fake, play } = await openAgentChat()
    play({ status: 'busy', turnStartedAt: Date.now() })
    fake.state.settings = { ...fake.state.settings, providers: { ...fake.state.settings.providers, antigravity: { ...fake.state.settings.providers.antigravity, enabled: false } } }
    fake.emit('providersChanged', await fake.providersState())
    await expect.element(page.getByTestId('composer-stop')).toBeVisible()
    play({ status: 'idle', turnStartedAt: null })
    await expect.element(page.getByTestId('agent-off-note')).toBeVisible()
  })

  it('from a chat of another agent, the agent menu leads to Settings instead of listing it', async () => {
    await renderApp({ settings: { transcriptChat: true } }, switchedOff(STD.switcher.id))
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.hover(page.getByTestId('session-title'))
    await userEvent.click(page.getByTestId('composer-agent'))
    expect(menuItems()).toEqual(['Set up another agent…'])
    await userEvent.click(page.getByTestId('composer-agent-more'))
    await settingsShown()
  })

  it('with several agents off, the agent menu leads to the page about all of them', async () => {
    await renderApp({ settings: { transcriptChat: true } }, (fake) => {
      switchedOff(STD.switcher.id)(fake)
      withAgents([agentInfo('claude'), agentInfo('antigravity', AGY_OFF), agentInfo('codex', AGY_OFF)])(fake)
    })
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.hover(page.getByTestId('session-title'))
    await userEvent.click(page.getByTestId('composer-agent'))
    await userEvent.click(page.getByTestId('composer-agent-more'))
    await expect.element(page.getByTestId('providers-section')).toBeVisible()
  })
})

describe('words about an agent', () => {
  it('name the chat\'s own when it cannot be stopped', async () => {
    const { fake, play } = await openAgentChat()
    fake.override('chatInterrupt', async () => { throw new Error('gone') })
    play({ status: 'busy', turnStartedAt: Date.now() })
    await userEvent.click(page.getByTestId('composer-stop'))
    await expect.element(page.getByText(/Could not stop Antigravity/)).toBeVisible()
  })
})
