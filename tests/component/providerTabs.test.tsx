/** Which agent a session belongs to, wherever a session is listed (plan 8.2). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asPtyId } from '@shared/domain/ids'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { renderApp } from './renderApp'
import { FIXTURE_SESSIONS } from './fakeApiary'
import { clickRowAction, sidebarSession, until } from './helpers'
import { must } from './must'
import { withProviders } from './providerFixtures'

const LONG = 'Fix the CSV export so that quoted commas and newlines survive a round trip through the importer'
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const badges = (inside: Element): HTMLElement[] => [...inside.querySelectorAll<HTMLElement>('.provider-badge')]
const tabs = (): HTMLElement[] => all('[data-testid="session-tab"]')
const tabNamed = (title: string): HTMLElement => must(tabs().find((t) => t.textContent.includes(title)))

/** Opens a sidebar session and moves off the row, or its hover card opens over the next click. */
async function open(title: string): Promise<void> {
  await userEvent.click(sidebarSession(title))
  await userEvent.hover(page.getByTestId('session-title'))
}

const two = { antigravity: [STD.switcher.id] }

describe('the agent of a session', () => {
  it('Claude alone shows none', async () => {
    await renderApp()
    await open(STD.csv.title)
    await open(STD.switcher.title)
    await userEvent.click(page.getByTestId('session-tab-list'))
    await expect.element(page.getByTestId('tab-list-menu')).toBeVisible()
    expect(all('.provider-badge')).toHaveLength(0)
    expect(tabNamed(STD.csv.title).querySelector('[role="tab"]')?.getAttribute('aria-label')).toBeNull()
  })

  it('agents differ with colour removed', async () => {
    await renderApp({}, withProviders({}, two))
    await open(STD.csv.title)
    await open(STD.switcher.title)
    await until(() => badges(document.body).length > 0)
    const claude = must(badges(tabNamed(STD.csv.title))[0])
    const other = must(badges(tabNamed(STD.switcher.title))[0])
    // Letters and outline, neither of which is a colour.
    expect(claude.textContent).toBe('CC')
    expect(other.textContent).toBe('AG')
    expect(claude.querySelector('svg > *')?.tagName).not.toBe(other.querySelector('svg > *')?.tagName)
  })

  it('a long title is cut before the badge', async () => {
    const opts = { sessions: FIXTURE_SESSIONS.map((s) => (s.sessionId === STD.switcher.id ? { ...s, title: LONG } : s)) }
    await renderApp(opts, withProviders(opts, two))
    await open(STD.csv.title)
    await open(LONG)
    await open(STD.repoRoot.title)
    await open(STD.worktree.title)
    await until(() => badges(document.body).length > 0)
    await page.viewport(700, 700)
    const tab = tabNamed('Fix the CSV export')
    const text = must(tab.querySelector<HTMLElement>('.session-tab-text'))
    await until(() => text.scrollWidth > text.clientWidth)
    const badge = must(badges(tab)[0])
    expect(badge.getBoundingClientRect().width).toBe(18)
    expect(badge.getBoundingClientRect().right).toBeLessThanOrEqual(text.getBoundingClientRect().left)
    expect(tab.querySelector('[role="tab"]')?.getAttribute('aria-label')).toMatch(new RegExp(`^Antigravity, ${LONG}`))
    await page.viewport(1400, 800)
  })

  it('names the agent on the row, the Active list, the header, the tab list and the import dialog', async () => {
    const { fake } = await renderApp({}, withProviders({}, two))
    await open(STD.csv.title)
    await open(STD.switcher.title)
    const named = (selector: string): string[] => all(selector).flatMap((el) => badges(el).map((b) => b.getAttribute('aria-label') ?? ''))
    await until(() => named('[data-testid="session-item"]').includes('Antigravity'))
    expect(named('[data-testid="session-item"]')).toContain('Claude')
    await until(() => named('[data-testid="active-tab-row"]').length > 0)
    expect(named('.session-header')).toEqual(['Antigravity'])
    await userEvent.click(page.getByTestId('session-tab-list'))
    await until(() => named('[data-testid="tab-list-row"]').length === 2)
    await userEvent.keyboard('{Escape}')
    fake.emit('openImportDialog')
    await expect.element(page.getByTestId('import-dialog')).toBeVisible()
    await until(() => named('.import-row').length > 0)
  })

  it('words that name the agent name the session\'s own', async () => {
    const opts = { sessions: FIXTURE_SESSIONS.map((s) => (s.sessionId === STD.switcher.id ? { ...s, isLive: true } : s)) }
    await renderApp(opts, withProviders(opts, two))
    await open(STD.switcher.title)
    await userEvent.click(page.getByTestId('resume-button'))
    await expect.element(page.getByTestId('conflict-dialog')).toMatchTextContent('Another Antigravity process (pid 4242)')
    // agy cannot fork a conversation, so the dialog offers only what works.
    expect(document.querySelector('[data-testid="conflict-fork"]')).toBeNull()
    await userEvent.click(page.getByTestId('conflict-cancel'))
    await clickRowAction(STD.switcher.title, 'delete-session-button')
    const dialog = page.getByTestId('delete-session-dialog')
    await expect.element(dialog).toMatchTextContent('where Antigravity keeps its conversations')
    expect(dialog.element().textContent).not.toContain('.claude')
  })

  it('asks for the first message of a new session by its agent\'s name', async () => {
    const opts = { settings: { transcriptChat: true, newSessionsInChat: true } }
    await renderApp(opts, (fake) => {
      withProviders(opts, {})(fake)
      // The fake starts Claude whatever was asked; main answers with the agent picked.
      fake.override('newSessionInProject', async () => ({ ptyId: asPtyId('new:1'), cwd: '/fixture/work-a', label: 'work-a', provider: 'antigravity', sessionId: null }))
    })
    await until(() => badges(document.body).length > 0)
    const toggle = all('[data-testid="project-toggle"]').find((t) => t.querySelector('.project-label')?.textContent === 'work-a')
    await userEvent.click(must(toggle?.closest('[data-testid="project-group"]')?.querySelector<HTMLElement>('[data-testid="new-session-button"]')))
    await userEvent.click(page.getByRole('menuitem', { name: 'New Antigravity session here' }))
    await expect.element(page.getByTestId('pending-chat-input')).toHaveAttribute('placeholder', 'Message Antigravity — Enter to send, Shift+Enter for a new line')
  })

  it('links a switched session both ways in the header', async () => {
    await renderApp({}, withProviders({}, { ...two, continuedFrom: { [STD.switcher.id]: STD.csv.id } }))
    await open(STD.switcher.title)
    const back = page.getByTestId('session-link-back')
    await expect.element(back).toMatchTextContent(STD.csv.title)
    await userEvent.click(back)
    await expect.element(page.getByTestId('session-title')).toMatchTextContent(STD.csv.title)
    const forward = page.getByTestId('session-link-forward')
    await expect.element(forward).toMatchTextContent(STD.switcher.title)
    await userEvent.click(forward)
    await expect.element(page.getByTestId('session-title')).toMatchTextContent(STD.switcher.title)
  })

  it('offers to carry a tab over to the other agent from its menu', async () => {
    await renderApp({}, withProviders({}, two))
    await open(STD.csv.title)
    await userEvent.click(must(tabs()[0]).querySelector('[role="tab"]') ?? must(tabs()[0]), { button: 'right' })
    await userEvent.click(page.getByRole('menuitem', { name: 'Continue in Antigravity…' }))
    await expect.element(page.getByTestId('provider-switch-dialog')).toBeVisible()
  })
})
