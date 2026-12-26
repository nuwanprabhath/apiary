/** What a person chose for one agent over the choices for all of them (its page in Settings). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { AppSettingsPayload } from '@shared/domain/settings'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import type { FakeApiary } from './fakeApiary'
import { openFolderPlus, openWorktreeDialog, sidebarSession, until } from './helpers'
import { must } from './must'
import { withProviders } from './providerFixtures'
import { renderApp } from './renderApp'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const items = (): string[] => [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)
const plusOf = (label: string): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === label)
    ?.closest('[data-testid="project-group"]')?.querySelector<HTMLElement>('[data-testid="new-session-button"]') ?? null

const LIBRARY = { groups: [{ id: 'g1', name: 'Work' }], groupAssignments: { '/fixture/work-a': 'g1' } }

/** Claude and Antigravity on, the CSV session Antigravity's. */
async function start(settings: Partial<AppSettingsPayload>, tagged = [STD.csv.id]): Promise<FakeApiary> {
  const { fake } = await renderApp({ settings, library: LIBRARY }, withProviders({}, { antigravity: tagged }))
  await until(() => document.querySelector('.provider-badge') !== null)
  return fake
}

describe('an agent hidden from the start menus', () => {
  const HIDDEN: Partial<AppSettingsPayload> = { transcriptChat: true, providerOptions: { antigravity: { showInStartMenus: false } } }

  it('is offered by no "+" and by no worktree dialog, which start the other one straight away', async () => {
    const fake = await start(HIDDEN)
    await expect.poll(() => plusOf('work-a')?.title).toBe('New Claude Code session in work-a')
    await userEvent.click(must(plusOf('work-a')))
    await until(() => fake.callsTo('newSessionInProject').length === 1)
    expect(fake.callsTo('newSessionInProject')[0]).toEqual(['/fixture/work-a'])

    expect(page.getByTestId('group-new-session-button').element().getAttribute('aria-haspopup')).toBeNull()
    await openWorktreeDialog('repo-c')
    expect(document.querySelector('.provider-choice')).toBeNull()
  })

  it('keeps its sessions, and a chat can still go on in it: hiding is only about starting', async () => {
    await start(HIDDEN, [STD.switcher.id])
    await expect.element(sidebarSession(STD.switcher.title)).toBeVisible()
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.click(page.getByTestId('composer-agent'))
    await expect.element(page.getByTestId('composer-agent-antigravity')).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(page.getByTestId('session-tab-label'), { button: 'right' })
    await until(() => items().includes('Rename…'))
    expect(items().filter((i) => i.startsWith('Continue in'))).toEqual(['Continue in Antigravity…'])
  })
})

describe('an agent\'s own way to open', () => {
  const startIn = async (agent: string): Promise<void> => {
    await openFolderPlus('work-a')
    await userEvent.click(page.getByRole('menuitem', { name: `New ${agent} session here` }))
  }

  it('its sessions are chats while the others are terminals', async () => {
    await start({ transcriptChat: false, providerOptions: { antigravity: { openAs: 'chat' } } })
    await userEvent.click(sidebarSession(STD.csv.title))
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    await userEvent.click(sidebarSession(STD.switcher.title))
    await until(() => q('chat-timeline') === null)
  })

  it('its new sessions open in the chat while the others open in the terminal', async () => {
    await start({ transcriptChat: true, newSessionsInChat: false, providerOptions: { antigravity: { newInChat: true } } })
    await startIn('Antigravity')
    await expect.element(page.getByTestId('pending-chat')).toBeVisible()
    await startIn('Claude')
    await expect.element(page.getByTestId('terminal-session')).toBeVisible()
  })

  it('its new sessions open in the terminal when it runs in terminals, whatever the others do', async () => {
    await start({ transcriptChat: true, newSessionsInChat: true, providerOptions: { antigravity: { openAs: 'terminal' } } })
    await startIn('Antigravity')
    await expect.element(page.getByTestId('terminal-session')).toBeVisible()
    expect(q('pending-chat')).toBeNull()
    await startIn('Claude')
    await expect.element(page.getByTestId('pending-chat')).toBeVisible()
  })
})

describe('an agent\'s own auto continue', () => {
  const autoRow = (): HTMLElement | null => document.querySelector('[data-testid="composer-setting-option"][data-setting="autoContinue"]')
  const openMenu = async (): Promise<string | undefined> => {
    await userEvent.click(page.getByTestId('composer-commands'))
    await until(() => autoRow() !== null)
    await userEvent.hover(must(autoRow()))
    await until(() => q('composer-command-footer')?.textContent.startsWith('Auto continue') === true)
    return q('composer-command-footer')?.querySelector('.chat-command-footer-text')?.textContent
  }

  it('is what its chats follow, and the menu says whose choice it is', async () => {
    await start({ transcriptChat: true, autoContinue: false, providerOptions: { claude: { autoContinue: true } } }, [STD.switcher.id])
    await userEvent.click(sidebarSession(STD.csv.title))
    expect(await openMenu()).toBe('Auto continue: On — all Claude chats (Settings)')
    expect(autoRow()?.getAttribute('aria-checked')).toBe('true')
  })

  it('decides whether a chat\'s own choice is worth a pill', async () => {
    const own = { chatSettings: { [STD.csv.id]: { autoContinue: true } } }
    await renderApp({ settings: { transcriptChat: true, autoContinue: true, providerOptions: { claude: { autoContinue: false } } }, library: own })
    await userEvent.click(sidebarSession(STD.csv.title))
    await expect.element(page.getByTestId('auto-continue-pill')).toBeVisible()
  })
})
