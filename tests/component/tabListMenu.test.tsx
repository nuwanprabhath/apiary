import { afterEach, describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { PersistedTab, WindowLayoutReport } from '@shared/domain/tabs'
import { renderApp } from './renderApp'
import { sidebarSession, mouse, until } from './helpers'
import { must } from './must'

const TITLES = ['Fix CSV export bug', 'Add worktree switcher', 'Repo root session']

const all = (id: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const button = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="session-tab-list"]')
const rows = (): HTMLElement[] => all('tab-list-row')
const strip = (): string[] => all('session-tab-label').map((t) => t.textContent.trim())
const rowTitles = (): string[] => rows().map((r) => r.querySelector('[data-testid="tab-list-title"]')!.textContent.trim())

/** Opens `titles` from the standard sessions. */
async function openTabs(titles: string[]): Promise<void> {
  await renderApp()
  for (const title of titles) await userEvent.click(sidebarSession(title))
  await mouse.move(1, 1)
}

/** A window that starts with `count` tabs, as a restored one does: opening them one by one takes a slow machine a second each. */
async function restoreTabs(count: number): Promise<void> {
  const sessions = Array.from({ length: count }, (_, i) => ({
    sessionId: `aaaaaaaa-0000-0000-0000-${String(i).padStart(12, '0')}`,
    title: `Extra session ${i + 1}`,
    projectPath: '/fixture/work-a',
  }))
  const tabs = sessions.map((s): PersistedTab => ({ key: s.sessionId, view: 'transcript', shells: [], activeShell: null }))
  const restore: WindowLayoutReport = { number: 1, layout: { preset: 'single', panes: [{ id: 'left', tabs, activeTab: must(tabs.at(-1)).key }] }, live: [] }
  history.replaceState(null, '', `${location.pathname}?${new URLSearchParams({ restore: JSON.stringify(restore) }).toString()}`)
  await renderApp({ sessions })
  await until(() => strip().length === count)
}

async function openMenu(): Promise<void> {
  await userEvent.click(button()!)
  await until(() => document.querySelector('[data-testid="tab-list-menu"]') !== null)
}

describe('tab list menu', () => {
  afterEach(() => { history.replaceState(null, '', location.pathname) })

  it('lists every tab of the pane in order with the active one marked', async () => {
    await openTabs(TITLES)
    await openMenu()
    expect(rowTitles()).toEqual(strip())
    expect(rowTitles()).toEqual(TITLES)
    const current = rows().filter((r) => r.getAttribute('aria-current') === 'true')
    expect(current).toHaveLength(1)
    expect(must(current[0]).textContent).toContain('Repo root session')
    expect(button()!.getAttribute('aria-label')).toBe('All tabs')
  })

  it('each row has an X that closes that tab and leaves the menu open on the rest', async () => {
    await openTabs(TITLES)
    await openMenu()
    const row = rows().find((r) => r.textContent.includes('Add worktree switcher'))!
    const close = row.closest('[data-testid="tab-list-item"]')!.querySelector<HTMLElement>('[data-testid="tab-list-close"]')!
    expect(close.getAttribute('aria-label')).toBe('Close Add worktree switcher')
    await userEvent.hover(row)
    await userEvent.click(close)
    await until(() => strip().length === 2)
    expect(strip()).toEqual(['Fix CSV export bug', 'Repo root session'])
    expect(document.querySelector('[data-testid="tab-list-menu"]')).not.toBeNull()
    expect(rowTitles()).toEqual(['Fix CSV export bug', 'Repo root session'])
  })

  it('choosing a row selects that tab and closes the menu', async () => {
    await openTabs(TITLES)
    await openMenu()
    await userEvent.click(must(rows()[0]))
    await until(() => document.querySelector('[data-testid="tab-list-menu"]') === null)
    expect(all('session-tab').find((t) => t.dataset.active === 'true')!.textContent).toContain('Fix CSV export bug')
  })

  it('Alt+ArrowDown moves the highlighted tab one place right in the strip', async () => {
    await openTabs(TITLES)
    await openMenu()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await until(() => strip()[1] === 'Fix CSV export bug')
    expect(strip()).toEqual(['Add worktree switcher', 'Fix CSV export bug', 'Repo root session'])
    expect(rowTitles()).toEqual(strip())
    expect(rows().find((r) => r.dataset.highlighted === 'true')!.textContent).toContain('Fix CSV export bug')
    expect(document.querySelector('[data-testid="tab-list-menu"]')).not.toBeNull()
  })

  it('dragging a row to another position reorders the strip', async () => {
    await openTabs(TITLES)
    await openMenu()
    const from = must(rows()[0]).getBoundingClientRect()
    const to = must(rows()[2]).getBoundingClientRect()
    await mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await mouse.down()
    await mouse.move(to.x + to.width / 2, to.y + to.height - 3, 8)
    await mouse.up()
    await until(() => strip()[2] === 'Fix CSV export bug')
    expect(strip()).toEqual(['Add worktree switcher', 'Repo root session', 'Fix CSV export bug'])
    expect(document.querySelector('[data-testid="tab-list-menu"]')).not.toBeNull()
  })

  it('the filter appears above 8 tabs and hides the reorder affordances while it has text', async () => {
    await restoreTabs(9)
    await openMenu()
    const filter = document.querySelector<HTMLInputElement>('[data-testid="tab-list-filter"]')!
    expect(filter).not.toBeNull()
    expect(document.activeElement).toBe(filter)
    expect(rows().every((r) => r.draggable)).toBe(true)
    await userEvent.keyboard('n 3')
    await until(() => rows().length === 1)
    expect(must(rows()[0]).draggable).toBe(false)
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(strip().indexOf('Extra session 3')).toBe(2)
    await userEvent.clear(filter)
    await userEvent.keyboard('zzz')
    await until(() => document.querySelector('[data-testid="tab-list-empty"]') !== null)
    expect(document.querySelector('[data-testid="tab-list-empty"]')!.textContent).toBe('No tabs match')
  })

  it('Escape closes and returns focus to the button', async () => {
    await openTabs(TITLES)
    await openMenu()
    await userEvent.keyboard('{Escape}')
    await until(() => document.querySelector('[data-testid="tab-list-menu"]') === null)
    expect(document.activeElement).toBe(button())
  })

  it('the button is hidden with fewer than 2 tabs', async () => {
    await openTabs(['Fix CSV export bug'])
    expect(button()).toBeNull()
    await userEvent.click(sidebarSession('Add worktree switcher'))
    await until(() => button() !== null)
  })
})
