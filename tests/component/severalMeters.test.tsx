import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { asAccountId } from '@shared/domain/ids'
import { renderApp, unmountApp } from './renderApp'
import { mouse, sidebarSession, until } from './helpers'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { agentInfo, fiveAgents, meterOf, withAgents } from './moreAgents'

const CLAUDE: StatusBarItem = {
  pluginId: 'claude-usage', provider: 'claude', id: 'usage', icon: 'gauge', text: '5h 91% (2:20 pm) · 7d 2%', short: '91%',
  title: 'Claude usage', tone: 'warning', action: { kind: 'panel' }, detail: [],
}
const AGY: StatusBarItem = {
  pluginId: 'antigravity-usage', provider: 'antigravity', id: 'usage', icon: 'gauge', text: 'Five Hour 82% (3:10 pm)', short: '82%',
  title: 'Antigravity usage', tone: 'normal', action: { kind: 'panel' }, detail: [],
}

const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-testid^="status-item-"]')]
const order = (): string[] => items().map((el) => el.dataset.testid ?? '')
const badges = (): number => document.querySelectorAll('[data-testid="status-bar"] .provider-badge').length
const shown = (testId: string): string => document.querySelector<HTMLElement>(`[data-testid="${testId}"] .status-item-text`)?.innerText.trim() ?? ''

describe('several meters', () => {
  it('one provider looks as before', async () => {
    await page.viewport(1400, 800)
    await renderApp({ statusBar: [CLAUDE] })
    await until(() => items().length === 1)
    expect(shown('status-item-claude-usage-usage')).toBe(CLAUDE.text)
    expect(badges()).toBe(0)
    await page.viewport(620, 800)
    await new Promise(requestAnimationFrame)
    expect(shown('status-item-claude-usage-usage')).toBe(CLAUDE.text)
  })

  it('two meters keep their order when the focus moves', async () => {
    await page.viewport(1400, 800)
    const { fake } = await renderApp({ statusBar: [AGY, CLAUDE] })
    const want = ['status-item-claude-usage-usage', 'status-item-antigravity-usage-usage']
    await until(() => items().length === 2)
    expect(order()).toEqual(want)
    expect(badges()).toBe(2)
    expect(items().map((el) => el.querySelector('.provider-badge')?.getAttribute('aria-label'))).toEqual(['Claude', 'Antigravity'])
    expect(fake.state.sessions.length).toBeGreaterThan(1)
    for (const row of [0, 1]) {
      await userEvent.click(page.getByTestId('session-item').nth(row))
      await mouse.move(1, window.innerHeight - 1)
      expect(order()).toEqual(want)
    }
  })

  it('a narrow bar uses the short text', async () => {
    await page.viewport(1400, 800)
    await renderApp({ statusBar: [CLAUDE, AGY] })
    await until(() => items().length === 2)
    expect(shown('status-item-claude-usage-usage')).toBe(CLAUDE.text)
    await page.viewport(620, 800)
    await until(() => shown('status-item-claude-usage-usage') === '91%')
    expect(shown('status-item-antigravity-usage-usage')).toBe('82%')
    expect(badges()).toBe(2)
    await expect.element(page.getByTestId('status-item-antigravity-usage-usage')).toHaveAttribute('aria-label', `Antigravity usage: ${AGY.text}`)
  })

  describe('with their limits', () => {
    const HOUR = 60 * 60 * 1000
    const at = (ms: number, parts: Intl.DateTimeFormatOptions): string => new Date(ms).toLocaleString([], parts).replace(',', '').toLowerCase()
    const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true }
    const soon = Date.now() + 2 * HOUR
    const later = Date.now() + 80 * HOUR
    const REFRESH: StatusBarItem = { ...CLAUDE, id: 'refresh', icon: 'refresh', text: '', title: 'Refresh Claude usage now', tone: 'normal', action: { kind: 'refresh' } }
    const BARS: StatusBarItem = {
      ...CLAUDE, text: 'Personnel · 5h 91% (2:20 pm) · 7d 2%', account: 'Personnel',
      meters: [{ label: '5h', percent: 91, tone: 'warning', resetsAt: soon }, { label: '7d', percent: 2, tone: 'normal', resetsAt: later }],
    }
    const WEEKLY: StatusBarItem = { ...AGY, meters: [{ label: '7d', percent: 90, tone: 'warning', resetsAt: later }] }
    const words = (i = 0): string => items()[i]?.innerText.replace(/\s+/g, ' ').trim() ?? ''
    const box = (el: Element | null | undefined): DOMRect => el!.getBoundingClientRect()
    const show = async (px: number, width = 1400): Promise<void> => {
      await page.viewport(width, 800)
      localStorage.setItem('apiary.statusBarHeight', String(px))
      await renderApp({ statusBar: [BARS, REFRESH, WEEKLY] })
      await until(() => items().length === 2)
    }

    it('says more the taller the bar is, the next reset at every height', async () => {
      const day = at(later, { weekday: 'short' })
      const dayAndTime = at(later, { weekday: 'short', ...TIME })
      const said = new Map([
        [22, [`CC 5h 91% ${at(soon, TIME)} 7d 2%`, `AG 7d 90% ${dayAndTime}`]],
        [34, [`CC 5h 91% ${at(soon, TIME)} 7d 2% ${day}`, `AG 7d 90% ${day}`]],
        [52, [`CC 5h 91% ${at(soon, TIME)} 7d 2% ${dayAndTime}`, `AG 7d 90% ${dayAndTime}`]],
        [64, [`CC Personnel 5h 91% ${at(soon, TIME)} 7d 2% ${dayAndTime}`, `AG Antigravity 7d 90% ${dayAndTime}`]],
      ])
      for (const [px, want] of said) {
        await show(px)
        expect([words(0), words(1)], `${String(px)} px`).toEqual(want)
        unmountApp()
      }
    })

    it.each([34, 52, 64])('stands one agent under the other at %i px, the same limit in one column, inside the bar', async (px) => {
      await show(px)
      const [top, bottom] = items() as [HTMLElement, HTMLElement]
      expect(box(bottom).top).toBeGreaterThanOrEqual(box(top).bottom)
      expect(box(bottom.querySelector('.provider-badge')).bottom).toBeLessThanOrEqual(box(bottom).bottom)
      expect(box(bottom).left).toBe(box(top).left)
      const weekly = (el: HTMLElement | undefined) => [...el!.querySelectorAll('.status-meter-label')].find((l) => l.textContent === '7d')
      expect(box(weekly(bottom)).left).toBeCloseTo(box(weekly(top)).left, 1)
      const bar = box(document.querySelector('[data-testid="status-bar"]'))
      expect(box(top).top).toBeGreaterThanOrEqual(bar.top)
      expect(box(bottom).bottom).toBeLessThanOrEqual(bar.bottom)
    })

    it('says it all in its label, and colours only the limit that warns', async () => {
      await show(52)
      expect(items()[0]?.getAttribute('aria-label')).toBe(`Claude usage: ${BARS.text}`)
      expect(getComputedStyle(items()[0]!).backgroundColor).toBe('rgba(0, 0, 0, 0)')
      expect([...items()[0]!.querySelectorAll<HTMLElement>('.status-meter')].map((el) => el.dataset.tone)).toEqual(['warning', 'normal'])
    })

    it('a narrow bar keeps the tightest limit', async () => {
      await show(22, 620)
      await expect.poll(() => words()).toBe('CC 5h 91%')
    })

    it('one button at the end refreshes every agent, and turns while any is being read', async () => {
      await page.viewport(1400, 800)
      const { fake } = await renderApp({ statusBar: [BARS, REFRESH, WEEKLY] })
      const button = page.getByRole('button', { name: 'Refresh usage' })
      await userEvent.click(button)
      await until(() => fake.callsTo('statusBarRefresh').length === 2)
      expect(fake.callsTo('statusBarRefresh')).toEqual([['claude-usage'], ['antigravity-usage']])
      const refresh = button.element()
      expect(box(refresh).left).toBeGreaterThanOrEqual(box(items()[1]).right)
      expect(refresh.querySelector('.spinner')).toBeNull()
      fake.state.statusBar = [BARS, REFRESH, { ...WEEKLY, busy: true }]
      fake.emit('statusBarChanged')
      await until(() => refresh.querySelector('.spinner') !== null)
      expect(items().map((el) => el.dataset.refreshing)).toEqual([undefined, 'true'])
    })
  })

  it('the accounts filter hides Claude’s items only', async () => {
    await page.viewport(1400, 800)
    await renderApp({ statusBar: [CLAUDE,{ ...CLAUDE, id: 'usage:work', text: 'Work 5%' }, AGY] }, (f) => {
      const [main] = f.state.accounts.accounts
      if (main === undefined) return
      f.state.accounts = { ...f.state.accounts, accounts: [main, { ...main, id: asAccountId('work'), label: 'Work', isMain: false }] }
    })
    await until(() => items().length === 2)
    expect(order()).toEqual(['status-item-claude-usage-usage', 'status-item-antigravity-usage-usage'])
  })

  describe('of more than two agents', () => {
    const meter = (provider: string): string => `status-item-${provider}-usage-usage`
    const REFRESH: StatusBarItem = { ...CLAUDE, id: 'refresh', icon: 'refresh', text: '', title: 'Refresh Claude usage now', tone: 'normal', action: { kind: 'refresh' } }
    const open = async (hot: string[] = []) => {
      await page.viewport(1400, 800)
      const agents = fiveAgents()
      return renderApp({ statusBar: [{ ...CLAUDE, tone: 'normal' }, REFRESH, ...agents.slice(1).map((id) => meterOf(id, hot.includes(id) ? { tone: 'warning' } : {}))] }, (f) => {
        withAgents(agents.map((id) => agentInfo(id)))(f)
        for (const s of f.state.sessions) if (s.sessionId === STD.csv.id) s.provider = 'antigravity'
      })
    }

    it('shows the focused session\'s first and in full, and the rest behind one button', async () => {
      const { fake } = await open()
      await until(() => order().length === 2)
      expect(order()).toEqual([meter('claude'), 'status-item-claude-usage-refresh'])
      await userEvent.click(sidebarSession(STD.csv.title))
      await until(() => order()[0] === meter('antigravity'))
      expect(order()).toEqual([meter('antigravity')])
      expect(shown(meter('antigravity'))).toBe('Five Hour 12% (3:10 pm)')
      const more = page.getByRole('button', { name: 'Usage of 4 more agents' })
      await userEvent.click(more)
      const rows = [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)
      expect(rows).toEqual([`Claude${CLAUDE.text}`, 'CodexFive Hour 12% (3:10 pm)', 'OpenCodeFive Hour 12% (3:10 pm)', 'Fifth AgentFive Hour 12% (3:10 pm)'])
      const menu = page.getByTestId('more-usage-menu').element().getBoundingClientRect()
      expect(menu.bottom).toBeLessThanOrEqual(more.element().getBoundingClientRect().top)
      await userEvent.keyboard('{ArrowDown}{Enter}')
      await until(() => fake.callsTo('statusBarPanel').length === 1)
      expect(fake.callsTo('statusBarPanel')[0]).toEqual(['codex-usage', 'usage'])
    })

    it('never hides one that warns', async () => {
      await open(['opencode', 'codex'])
      await until(() => order().length === 4)
      expect(order()).toEqual([meter('claude'), 'status-item-claude-usage-refresh', meter('codex'), meter('opencode')])
      expect(shown(meter('opencode'))).toBe('12%')
      await expect.element(page.getByRole('button', { name: 'Usage of 2 more agents' })).toBeVisible()
    })
  })
})
