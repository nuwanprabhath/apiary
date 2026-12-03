import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { mouse, until } from './helpers'
import { scoutStatus, withMrDesk, withRegent, withScout } from './residentFixtures'

const order = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-testid^="resident-badge-"]')].map((b) => b.dataset.testid!.replace('resident-badge-', ''))
const badge = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="resident-badge-${id}"]`)!
const group = (): Element | null => document.querySelector('[data-testid="resident-reorder"]')
const menuItem = (label: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].find((i) => i.textContent?.includes(label) === true)

async function three(): Promise<Awaited<ReturnType<typeof renderApp>>['fake']> {
  const { fake } = await renderApp({}, (f) => { withRegent(f); withMrDesk(f); withScout(f) })
  await until(() => order().length === 3)
  return fake
}

async function rightClick(el: Element): Promise<void> {
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }))
  await until(() => document.querySelector('[role="menu"]') !== null)
}

async function startFromBar(): Promise<void> {
  await rightClick(document.querySelector('[data-testid="status-bar-floor"]')!)
  await userEvent.click(menuItem('Reorder residents')!)
  await until(() => group() !== null)
}

describe('reordering the residents in the status bar', () => {
  it.each([
    { count: 1, offered: false },
    { count: 2, offered: true },
  ])('with $count resident(s), the bar\'s and the badge\'s right-click menus offer it: $offered', async ({ count, offered }) => {
    await renderApp({}, (f) => { withRegent(f); if (count === 2) withMrDesk(f) })
    await until(() => order().length === count)
    await rightClick(document.querySelector('[data-testid="status-bar-floor"]')!)
    expect(menuItem('Reorder residents') !== undefined).toBe(offered)
    await userEvent.keyboard('{Escape}')
    await until(() => document.querySelector('[role="menu"]') === null)
    await rightClick(badge('regent'))
    expect(menuItem('Reorder residents') !== undefined).toBe(offered)
  })

  it('dragging Scout onto the left half of Regent puts it first, saved to the setting, in every badge order', async () => {
    const fake = await three()
    expect(order()).toEqual(['regent', 'mr-desk', 'scout'])
    await startFromBar()
    expect(badge('scout').draggable).toBe(true)
    const from = badge('scout').getBoundingClientRect()
    const to = badge('regent').getBoundingClientRect()
    await mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await mouse.down()
    await mouse.move(to.x + 3, to.y + to.height / 2, 8)
    await mouse.up()
    await until(() => order()[0] === 'scout')
    expect(order()).toEqual(['scout', 'regent', 'mr-desk'])
    expect(fake.state.settings.residents.map((c) => c.id)).toEqual(['scout', 'regent', 'mr-desk'])
    expect(group()).not.toBeNull()
  })

  it('the arrow keys move the focused badge, a click does not open its chat, and Done ends the mode', async () => {
    const fake = await three()
    await rightClick(badge('regent'))
    await userEvent.click(menuItem('Reorder residents')!)
    await until(() => group() !== null)
    badge('regent').focus()
    await userEvent.keyboard('{ArrowRight}')
    await until(() => order()[1] === 'regent')
    expect(fake.state.settings.residents.map((c) => c.id)).toEqual(['mr-desk', 'regent', 'scout'])
    await userEvent.click(badge('scout'))
    expect(document.querySelector('[data-testid="resident-popup"]')).toBeNull()
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="resident-reorder-done"]')!)
    await until(() => group() === null)
    expect(badge('scout').draggable).toBe(false)
  })

  it('Escape or a press outside ends it, and the badges open their chat again', async () => {
    await three()
    await startFromBar()
    await userEvent.keyboard('{Escape}')
    await until(() => group() === null)
    await startFromBar()
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="sidebar"]')!)
    await until(() => group() === null)
    expect(badge('scout').draggable).toBe(false)
    await userEvent.click(badge('scout'))
    await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
    expect(group()).toBeNull()
  })
})

describe('a resident\'s progress on its badge', () => {
  it('working with progress, the pill says the step, the count and the time left, and its bar fills; the hover card says it in words', async () => {
    const { fake } = await renderApp({}, (f) => { withScout(f) })
    await until(() => order().length === 1)
    const progress = { label: 'Reading tickets', done: 30, total: 120, etaMs: 180_000 }
    fake.emit('residentsChanged', [scoutStatus('working', { activity: 'Running tka sync sweep', progress })])
    await until(() => badge('scout').querySelector('[data-testid="resident-progress-count"]') !== null)
    expect(badge('scout').querySelector('.resident-activity')!.textContent).toBe('Reading tickets')
    expect(badge('scout').querySelector('[data-testid="resident-progress-count"]')!.textContent).toBe('30/120 · 3 min left')
    const bar = badge('scout').querySelector<HTMLElement>('[data-testid="resident-progress-bar"]')!
    const fill = getComputedStyle(bar, '::after').width
    expect(parseFloat(fill)).toBeCloseTo(bar.getBoundingClientRect().width * 0.25, 0)
    const r = badge('scout').getBoundingClientRect()
    await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 3)
    await until(() => document.querySelector('[data-testid="resident-hover-now"]') !== null)
    expect(document.querySelector('[data-testid="resident-hover-now"]')!.textContent).toContain('Reading tickets: 30 of 120, about 3 min left')
    fake.emit('residentsChanged', [scoutStatus('idle')])
    await until(() => badge('scout').querySelector('[data-testid="resident-progress-bar"]') === null)
  })
})
