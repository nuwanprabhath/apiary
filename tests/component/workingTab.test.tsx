import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BorderGlow } from '../../src/renderer/ui/BorderGlow'
import { renderApp } from './renderApp'
import { mountUi } from './mountUi'
import { sidebarSession, until } from './helpers'
import { must, take } from './must'

const tab = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="session-tab"]')

/** Every rule of the app's stylesheets that sits inside a `prefers-reduced-motion: reduce` block. */
function reducedMotionRules(): CSSStyleRule[] {
  const rules: CSSStyleRule[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      if (rule instanceof CSSStyleRule && rule.selectorText.startsWith(':root[data-motion="reduced"]')) rules.push(rule)
    }
  }
  return rules
}

describe('a working session is obvious', () => {
  it('a tab whose session is running says so, with a ring; a tab with no turn running has none', async () => {
    await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await until(() => tab() !== null)
    // Until main answers the window's tab report the tab reads the renderer's default, 'idle'; main then
    // says 'stopped', since no chat process runs before the first send. Wait for main's word, not the default.
    await expect.poll(() => tab()?.dataset.activity, { timeout: 5000 }).toBe('stopped')
    expect(tab()?.querySelector('.session-tab-ring')).toBeNull()
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    await userEvent.fill(page.getByTestId('composer-input'), 'hello')
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => tab()?.dataset.activity, { timeout: 5000 }).toBe('running')
    expect(tab()?.querySelector('.session-tab-ring')).not.toBeNull()
  })

  it('the running dot spins, the waiting dot keeps its pulse', async () => {
    await mountUi(<><span className="status-dot" data-status="running" /><span className="status-dot" data-status="waiting" /></>)
    const [running, waiting] = take([...document.querySelectorAll<HTMLElement>('.status-dot')], 2)
    expect(getComputedStyle(running).animationName).toBe('status-spin')
    expect(getComputedStyle(waiting).animationName).toBe('status-attention')
  })

  it('a tab whose session only left a command running has a still mark, not the ring', async () => {
    await renderApp({}, (f) => { f.override('activeTabs', async () => f.state.tabs.map((t) => ({ ...t, status: 'background' as const }))) })
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await expect.poll(() => tab()?.dataset.activity, { timeout: 5000 }).toBe('background')
    expect(tab()?.querySelector('.session-tab-ring')).toBeNull()
    const mark = page.getByRole('img', { name: 'background command running' })
    await expect.element(mark).toBeVisible()
    expect(getComputedStyle(mark.element()).animationName).toBe('none')
  })

  it('a running element\'s border glow travels; a waiting one holds still; both are rings', async () => {
    await mountUi(<>
      <div className="session-card" data-glow="running"><span className="session-tab-ring" /><BorderGlow /></div>
      <div className="session-card" data-glow="waiting"><BorderGlow /></div>
    </>)
    const [run, wait] = take([...document.querySelectorAll<HTMLElement>('.session-card')], 2)
    expect(getComputedStyle(run.querySelector('.session-tab-ring') as HTMLElement).animationName).toBe('status-spin')
    const beam = (card: Element): HTMLElement => must(card.querySelector<HTMLElement>('.border-glow-beam'))
    expect(getComputedStyle(beam(run)).animationName).toBe('border-glow')
    expect(getComputedStyle(beam(wait)).animationName).toBe('none')
    expect(getComputedStyle(beam(wait)).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  })

  it('reduced motion stops the spin and the glow but leaves a static mark', () => {
    const rules = reducedMotionRules()
    const stops = (sel: string): boolean => rules.some((r) => r.selectorText.includes(sel) && r.style.animationName === 'none')
    expect(stops('.status-dot[data-status="running"]')).toBe(true)
    expect(stops('.session-tab-ring')).toBe(true)
    expect(stops('[data-glow="running"] .border-glow-beam')).toBe(true)
  })
})
