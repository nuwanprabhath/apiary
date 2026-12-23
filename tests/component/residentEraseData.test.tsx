import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { withScout } from './residentFixtures'

const eraseButton = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="resident-action-scout-erase-data"]')

async function openResidents(): Promise<Awaited<ReturnType<typeof renderApp>>['fake']> {
  const { fake } = await renderApp({}, (f) => { withScout(f) })
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => eraseButton() !== null)
  return fake
}

describe('erasing what a resident keeps', () => {
  it('Scout\'s card has a button that asks first, in red; Cancel does nothing', async () => {
    const fake = await openResidents()
    expect(eraseButton()!.textContent).toBe('Erase stored data')
    expect(eraseButton()!.classList.contains('settings-destructive')).toBe(true)
    await userEvent.click(eraseButton()!)
    await until(() => document.querySelector('[data-testid="resident-confirm-dialog"]') !== null)
    const dialog = document.querySelector('[data-testid="resident-confirm-dialog"]')!
    expect(dialog.textContent).toContain('Erase stored data for Scout?')
    expect(dialog.querySelector('[data-testid="resident-confirm-ok"]')!.classList.contains('danger')).toBe(true)
    expect(dialog.textContent).toContain('Nothing in GitLab changes')
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="resident-confirm-cancel"]')!)
    await until(() => document.querySelector('[data-testid="resident-confirm-dialog"]') === null)
    expect(fake.callsTo('residentQuickAction')).toEqual([])
  })

  it('confirmed, it clears the chat and then runs the erase', async () => {
    const fake = await openResidents()
    await userEvent.click(eraseButton()!)
    await until(() => document.querySelector('[data-testid="resident-confirm-ok"]') !== null)
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="resident-confirm-ok"]')!)
    await until(() => fake.callsTo('residentQuickAction').length === 1)
    expect(fake.callsTo('residentClear')).toEqual([['scout']])
    expect(fake.callsTo('residentQuickAction')).toEqual([['scout', 'erase-data']])
  })

  it('is never in the badge\'s right-click menu', async () => {
    await renderApp({}, (f) => { withScout(f) })
    const badge = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="resident-badge-scout"]')
    await until(() => badge() !== null)
    const r = badge()!.getBoundingClientRect()
    badge()!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }))
    await until(() => document.querySelector('[role="menu"]') !== null)
    const labels = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].map((e) => e.textContent)
    expect(labels).toContain('Scout now')
    expect(labels).not.toContain('Erase stored data')
  })
})
