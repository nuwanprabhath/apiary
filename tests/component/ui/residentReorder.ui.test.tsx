import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { withMrDesk, withRegent, withScout } from '../residentFixtures'
import { reviewUi } from './review'

/** "Reorder residents": the three badges in their dashed group with Done, in a short and a tall bar. */
describe('UI: reordering residents', () => {
  it.each([22, 52])('reorder mode in a %i px bar', async (px) => {
    localStorage.setItem('apiary.statusBarHeight', String(px))
    await renderApp({}, (f) => { withRegent(f); withMrDesk(f); withScout(f) })
    await until(() => document.querySelectorAll('[data-testid^="resident-badge-"]').length === 3)
    const floor = document.querySelector('[data-testid="status-bar-floor"]')!
    const r = floor.getBoundingClientRect()
    floor.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }))
    await until(() => document.querySelector('[data-testid="context-menu-reorder-residents"]') !== null)
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="context-menu-reorder-residents"]')!)
    await until(() => document.querySelector('[data-testid="resident-reorder"]') !== null)
    await reviewUi(`resident reorder bar ${String(px)}`, { widths: [620, 1000] })
  })
})
