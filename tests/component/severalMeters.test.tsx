import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { asAccountId } from '@shared/domain/ids'
import { renderApp } from './renderApp'
import { mouse, until } from './helpers'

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
})
