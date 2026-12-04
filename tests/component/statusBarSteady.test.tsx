import { describe, it, expect } from 'vitest'
import { renderApp } from './renderApp'
import { settled as layoutSettled, until } from './helpers'
import { scoutStatus, withScout } from './residentFixtures'

const bar = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="status-bar"]')!
/** The bar's height once its height transition has run out, so a change would show. */
const settled = async (): Promise<number> => {
  await layoutSettled(() => String(bar().getBoundingClientRect().height), 12)
  return bar().getBoundingClientRect().height
}

describe('the status bar with a resident in it', () => {
  it('keeps one height while the resident goes idle, works, shows progress and finds something', async () => {
    // Scout flips between idle and working all cycle; a bar that followed it moved the whole
    // workspace, and on Linux a pane's scrollbar came and went with it.
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => document.querySelector('[data-testid="resident-badge-scout"]') !== null)
    const heights: number[] = []
    for (const status of [
      scoutStatus('idle'),
      scoutStatus('working', { activity: 'Judging tickets', progress: { label: 'Judging tickets', done: 12, total: 714, etaMs: 4_000_000 } }),
      scoutStatus('idle'),
      scoutStatus('idle', { pending: { count: 2, summary: '2 updates for you', items: ['#12 (2)'] } }),
      scoutStatus('working', { activity: 'Waiting on 2 background tasks' }),
    ]) {
      fake.emit('residentsChanged', [status])
      await until(() => document.querySelector('[data-testid="resident-badge-scout"]')?.getAttribute('data-state') === status.state)
      heights.push(await settled())
    }
    expect(new Set(heights).size).toBe(1)
    // Tall enough for the pill's two lines.
    expect(heights[0]).toBeGreaterThan(document.querySelector('[data-testid="resident-badge-scout"]')!.getBoundingClientRect().height)
  })
})
