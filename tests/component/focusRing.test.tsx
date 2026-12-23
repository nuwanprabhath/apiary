import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession } from './helpers'
import { must } from './must'
import { openScout, TICKETS } from './ticketFixtures'

/**
 * Chromium's own focus ring (`outline: auto`, in the OS accent colour — a white-and-orange double
 * border on a machine set to orange) must never show: keyboard focus is the app's ring. Checked on
 * every focusable element on screen rather than a list, so an element added later is covered too.
 * The app's ring must also show whole (one drawn outside a control is cut by whatever clips it) and
 * keep off the words inside it.
 */
const FOCUSABLE = 'button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])'

/** How far the ring (outline, or a field's halo) reaches past the element. */
function reach(style: CSSStyleDeclaration): number {
  const outline = style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  const halo = style.boxShadow.includes('inset') || style.boxShadow === 'none' ? 0 : parseFloat(/ 0px 0px 0px (\d+(?:\.\d+)?)px/.exec(style.boxShadow)?.[1] ?? '0')
  return Math.max(outline, halo)
}

/** Where a container cuts the ring, or null when all of it shows. */
function cutBy(el: HTMLElement): string | null {
  const r = el.getBoundingClientRect()
  const by = Math.max(0, reach(getComputedStyle(el)))
  for (let up = el.parentElement; up !== null && up !== document.body; up = up.parentElement) {
    const s = getComputedStyle(up)
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
    const c = up.getBoundingClientRect()
    const scrolls = up.scrollHeight > up.clientHeight + 1 || up.scrollWidth > up.clientWidth + 1
    if (scrolls) return null
    const over = Math.max(c.left - r.left, r.right - c.right, c.top - r.top, r.bottom - c.bottom) + by
    if (over > 0.5) return `${over.toFixed(1)}px past .${up.className}`
  }
  return null
}

/** How close the ring comes to the words inside it, or null when it has room or there are none. */
function squeezes(el: HTMLElement): string | null {
  const style = getComputedStyle(el)
  const words = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '')
  if (style.outlineStyle === 'none' || words.length === 0) return null
  const range = document.createRange()
  range.selectNodeContents(must(words[0]))
  const room = range.getBoundingClientRect().left - el.getBoundingClientRect().left + parseFloat(style.outlineOffset)
  return room < 1 ? `${room.toFixed(1)}px` : null
}

async function offenders(): Promise<string[]> {
  // A key press first: Chromium only draws its ring for keyboard focus, and a focus() call after
  // one counts as keyboard focus — exactly how it appeared (Escape closing a dialog hands focus back).
  await userEvent.keyboard('{Shift}')
  const bad: string[] = []
  for (const el of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el.offsetParent === null || el.hasAttribute('disabled')) continue
    el.focus()
    if (document.activeElement !== el) continue
    const style = getComputedStyle(el)
    const name = `${el.tagName.toLowerCase()}.${el.className} [${el.getAttribute('data-testid') ?? ''}]`
    if (style.outlineStyle !== 'none' && style.outlineStyle !== 'solid') bad.push(`${name} outline: ${style.outlineStyle}`)
    const cut = cutBy(el)
    if (cut !== null) bad.push(`${name} ring cut: ${cut}`)
    const tight = squeezes(el)
    if (tight !== null) bad.push(`${name} ring ${tight} from its words`)
    // Keyboard focus is still shown: the app's ring, or the element's own focus style.
    expect(el.matches(':focus-visible')).toBe(true)
  }
  return bad
}

describe('focus ring', () => {
  it('in every section of Settings', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } })
    fake.emit('openSettingsDialog')
    await expect.element(page.getByTestId('settings-dialog')).toBeVisible()
    await Promise.all(document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)).map((a) => a.finished))
    for (const nav of document.querySelectorAll<HTMLElement>('.settings-nav-item')) {
      nav.click()
      expect(await offenders()).toEqual([])
    }
  })

  it('every focused element shows the app\'s ring, whole — sidebar, session pane, chat box', async () => {
    await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await expect.element(page.getByTestId('composer-input')).toBeVisible()
    expect(await offenders()).toEqual([])
  })

  it('in a resident\'s popup, whose buttons are often only words', async () => {
    await openScout(TICKETS)
    await userEvent.click(page.getByTestId('proactive-tab-tickets'))
    await expect.element(page.getByTestId('tickets-tab')).toBeVisible()
    expect(await offenders()).toEqual([])
  })

  it('nor in an open menu or dialog', async () => {
    await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('composer-model-pill'))
    expect(await offenders()).toEqual([])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(sidebarSession('Fix CSV export bug'), { button: 'right' })
    await expect.element(page.getByTestId('sidebar-menu')).toBeVisible()
    expect(await offenders()).toEqual([])
  })
})
