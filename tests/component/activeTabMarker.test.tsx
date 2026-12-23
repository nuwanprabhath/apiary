import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'

/**
 * The tab in front is told by shape: it is the page's own surface, touching the page. No status
 * uses that shape, because a working or waiting tab that outshone it read as the one in front, and
 * a reply went to the wrong chat.
 */
const RUNNING = '11111111-1111-1111-1111-111111111111'

async function twoTabs(status: (key: string) => 'running' | 'waiting' | 'idle'): Promise<void> {
  await renderApp({}, (f) => {
    f.override('activeTabs', async () => f.state.tabs.map((t) => ({ ...t, status: status(t.key) })))
  })
  await userEvent.click(sidebarSession('Fix CSV export bug'))
  await userEvent.click(sidebarSession('Add worktree switcher'))
  await until(() => document.querySelectorAll('[data-testid="session-tab"]').length === 2)
}

const tabs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-testid="session-tab"]')]
const front = (): HTMLElement => tabs().find((t) => t.dataset.active === 'true')!
const back = (): HTMLElement => tabs().find((t) => t.dataset.active !== 'true')!

describe('the tab in front', () => {
  it('is the page\'s own colour and reaches the page with no gap', async () => {
    await twoTabs(() => 'idle')
    const card = document.querySelector<HTMLElement>('[data-testid="session-card"]')!
    expect(getComputedStyle(front()).backgroundColor).toBe(getComputedStyle(card).backgroundColor)
    const bar = document.querySelector<HTMLElement>('[data-testid="session-tab-bar"]')!
    expect(front().getBoundingClientRect().bottom).toBe(bar.getBoundingClientRect().bottom)
    // The feet where it meets the page, on both sides.
    expect(getComputedStyle(front(), '::before').backgroundImage).toContain('radial-gradient')
    expect(getComputedStyle(front(), '::after').backgroundImage).toContain('radial-gradient')
  })

  it.each(['running', 'waiting'] as const)('is the only one with that shape beside a %s tab', async (status) => {
    await twoTabs((key) => (key === RUNNING ? status : 'idle'))
    await until(() => back().dataset.activity === status)
    expect(getComputedStyle(back()).backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(getComputedStyle(back(), '::after').backgroundImage).toBe('none')
    // Its tint stops short of the page.
    expect(parseFloat(getComputedStyle(back(), '::after').bottom)).toBeGreaterThan(0)
  })
})
