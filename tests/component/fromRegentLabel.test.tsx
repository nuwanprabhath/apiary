import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'
import { must } from './must'
import { withProviders } from './providerFixtures'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'

const TITLE = 'Fix CSV export bug'

describe('messages Regent sends into a session', () => {
  it('are labelled From Regent, without the bracket prefix', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession(TITLE))
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    const sessionId = fake.state.sessions.find((s) => s.title === TITLE)!.sessionId
    const next: ChatState = {
      ...emptyChatState(asSessionId(sessionId)), status: 'idle',
      live: [{ uuid: 'r-1', role: 'user', timestampMs: null, isSidechain: false, blocks: [{ type: 'text', text: '[From Regent] yes, look into them' }] }],
    }
    fake.state.chats.set(sessionId, next)
    fake.emit('chatChanged', { kind: 'full', state: next })

    await expect.element(page.getByTestId('from-regent')).toHaveTextContent('From Regent')
    const bubble = document.querySelector('[data-from-regent="true"]')
    expect(bubble?.textContent).toContain('yes, look into them')
    expect(bubble?.textContent).not.toContain('[From Regent]')
  })

  it('a session Regent nudged says when', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } })
    const sessionId = fake.state.sessions.find((s) => s.title === TITLE)!.sessionId
    const regentNudged = { [sessionId]: new Date(2026, 11, 12, 9, 5).getTime() }
    fake.state.library = { ...fake.state.library, state: { ...fake.state.library.state, regentNudged } }
    fake.emit('libraryStateChanged', fake.state.library)
    await userEvent.click(sidebarSession(TITLE))
    await expect.poll(() => document.querySelector('[data-testid="regent-nudged"]')?.textContent ?? '').toMatch(/^Regent nudged · \d{1,2}:05/)
    const tab = document.querySelector('[data-testid="tab-regent-nudged"]')
    expect(tab?.getAttribute('aria-label')).toMatch(/^Regent nudged · \d{1,2}:05/)
    expect(tab?.closest('[data-testid="session-tab"]')?.textContent).toContain(TITLE)
  })

  it('the time gives way in a narrow pane, where a nudged tab is no wider than another', async () => {
    const opts = { library: { regentNudged: { [STD.switcher.id]: new Date(2026, 11, 12, 19, 19).getTime() } } }
    await renderApp(opts, withProviders(opts, { antigravity: [STD.switcher.id] }))
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.click(sidebarSession(STD.switcher.title))
    const time = (): HTMLElement => must(document.querySelector<HTMLElement>('[data-testid="tab-regent-nudged"]'))
    const width = (nudged: boolean): number => must([...document.querySelectorAll('[data-testid="session-tab"]')]
      .find((tab) => tab.contains(time()) === nudged)).getBoundingClientRect().width
    await page.viewport(1400, 800)
    await until(() => time().offsetWidth > 0)

    await page.viewport(760, 800)
    await expect.poll(() => width(true) - width(false)).toBeCloseTo(0, 0)
    expect(time().offsetWidth).toBe(0)
    // Said in full just below.
    expect(document.querySelector('[data-testid="regent-nudged"]')?.textContent).toMatch(/^Regent nudged · /)
  })
})
