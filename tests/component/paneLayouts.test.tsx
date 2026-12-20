import { describe, it, expect, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession, box, mouse, until, hoverWhenStill, clickRowAction } from './helpers'
import { must } from './must'

/**
 * Arranging sessions into a layout of up to four panes, from a hover picker — the macOS
 * window-tiling gesture, applied to panes inside one window.
 */

function all(id: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
}
function within(root: Element, id: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
}
function rightClick(el: Element): void {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
}
function row(title: string): HTMLElement {
  const el = all('session-item').find((e) => e.textContent?.includes(title))
  if (el === undefined) throw new Error(`No row for "${title}"`)
  return el.closest('.session-row-wrap') ?? el
}

/** Hovers `hoverFirst` then `button` and waits for the layout picker's own hover delay
 * (`HOVER_DELAY_MS`) to open it. Re-hovering on every poll tick would keep resetting that delay's
 * timer (`useHoverCard`'s `arm` clears and restarts it on every `mouseenter`), so the hover happens
 * once and only the wait for the picker polls.
 *
 * Waits for the picker that names `session` in its heading ("Open “…” here"), not whichever picker
 * is up first. Taking the first one failed now and then on CI: the zone clicked placed "Fix CSV
 * export bug" (the row clicked just before) instead of the session being placed. */
async function openPickerOn(button: Element, hoverFirst: Element, session: string, scrolled = false): Promise<HTMLElement> {
  const ours = (): HTMLElement | undefined => all('layout-picker').find((p) => p.textContent?.includes(`“${session}”`))
  await hoverWhenStill(hoverFirst)
  // The row's buttons show only while it is hovered.
  await until(() => (button as HTMLElement).checkVisibility({ visibilityProperty: true, opacityProperty: true }))
  // The picker's hover delay runs on a fake clock: on a loaded machine a real one let a late reflow
  // restart it under a still pointer, and the picker never opened. `Date` is faked with it and the
  // clock moves on every poll: a late scroll cancels the pending open and retries it once the
  // scroll has been quiet (`Date.now()`), on a timer, which a single jump left stranded.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    await hoverWhenStill(button)
    await until(() => button.matches(':hover'))
    if (scrolled) document.dispatchEvent(new Event('scroll'))
    await until(() => {
      vi.advanceTimersByTime(1000)
      return ours() !== undefined && all('layout-picker').length === 1
    })
  } finally {
    vi.useRealTimers()
  }
  return ours()!
}

/** Opens a session from the sidebar and waits until the sidebar has taken it in: the Active section
 * appears above the folders a moment after the click and pushes every row down, so a row hovered
 * before that slides out from under the still pointer, loses `:hover`, and its `display: none`
 * buttons can never be hovered. */
async function openFromSidebar(title: string): Promise<void> {
  await userEvent.click(sidebarSession(title))
  await until(() => all('active-tab-row').some((r) => r.textContent?.includes(title) === true))
}

describe('pane layouts', () => {
  it('resting on a sidebar row\'s split button offers the layouts, and a zone places the session there', async () => {
    await renderApp()
    await openFromSidebar('Fix CSV export bug')
    const target = row('Add worktree switcher')
    const picker = await openPickerOn(must(within(target, 'split-session-button')[0]), target, 'Add worktree switcher')

    await userEvent.click(must(within(picker, 'layout-zone-halves-h-1')[0]))

    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'halves-h')
    expect(all('session-column')).toHaveLength(2)
    expect(must(all('session-column')[0]).textContent).toContain('Add worktree switcher')
    expect(must(all('session-column')[1]).textContent).toContain('Fix CSV export bug')
    expect(all('layout-picker')).toHaveLength(0)
  })

  it('a plain click on the split button still opens to the side', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await clickRowAction('Add worktree switcher', 'split-session-button')
    await until(() => all('session-column').length === 2)
    expect(all('layout-picker')).toHaveLength(0)
  })

  it('a sidebar row\'s split button focuses the pane it just opened, not pane one', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await clickRowAction('Add worktree switcher', 'split-session-button')
    await until(() => all('session-column').length === 2)
    const last = must(all('session-column')[1])
    expect(last.textContent).toContain('Add worktree switcher')
    expect(last.getAttribute('data-active')).toBe('true')
  })

  it('the tab strip\'s split button focuses the pane it just opened', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('session-tab-split'))
    await until(() => all('session-column').length === 2)
    expect(must(all('session-column')[1]).getAttribute('data-active')).toBe('true')
  })

  it('placing a sidebar session via the picker focuses the new pane even in a non-first zone', async () => {
    await renderApp()
    await openFromSidebar('Fix CSV export bug')
    const target = row('Add worktree switcher')
    const picker = await openPickerOn(must(within(target, 'split-session-button')[0]), target, 'Add worktree switcher')
    // thirds-h zone 3 (0-indexed 2, testid suffix z+1) is the last zone: "Fix CSV export bug" fills
    // zone 1, zone 2 is left waiting, and the placed session lands last — not first, so a stale
    // fallback to "pane one" cannot pass this test by accident.
    await userEvent.click(must(within(picker, 'layout-zone-thirds-h-3')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'thirds-h')
    expect(must(all('session-column')[0]).textContent).toContain('Fix CSV export bug')
    expect(must(all('session-column')[0]).getAttribute('data-active')).not.toBe('true')
    const placed = must(all('session-column')[all('session-column').length - 1])
    expect(placed.textContent).toContain('Add worktree switcher')
    expect(placed.getAttribute('data-active')).toBe('true')
  })

  it('a tab moved to another zone is moved, not copied', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(sidebarSession('Add worktree switcher'))
    await until(() => all('session-tab').length === 2)

    const tab = all('session-tab').find((el) => el.textContent?.includes('Add worktree switcher'))!
    const picker = await openPickerOn(must(within(tab, 'session-tab-layout')[0]), tab, 'Add worktree switcher')
    await userEvent.click(must(within(picker, 'layout-zone-halves-v-2')[0]))

    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'halves-v')
    expect(within(must(all('session-column')[0]), 'session-tab')).toHaveLength(1)
    expect(must(all('session-column')[0]).textContent).toContain('Fix CSV export bug')
    const secondTabs = within(must(all('session-column')[1]), 'session-tab')
    expect(secondTabs).toHaveLength(1)
    expect(must(secondTabs[0]).textContent).toContain('Add worktree switcher')
  })

  it('Arrange… from a tab\'s menu opens the picker where the menu was', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    rightClick(must(all('session-tab')[0]))
    await until(() => all('tab-menu').length > 0)
    await userEvent.click(page.getByTestId('context-menu-arrange'))
    await until(() => all('layout-picker').length > 0)
    const picker = must(all('layout-picker')[0])
    await userEvent.click(must(within(picker, 'layout-zone-grid-4')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'grid')
    expect(all('session-column')).toHaveLength(4)
    expect(must(all('session-column')[3]).textContent).toContain('Fix CSV export bug')
  })

  it('closing the picker does not give focus back over a text field being typed in', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await until(() => all('layout-picker').length > 0)
    const other = document.createElement('input')
    document.body.append(other)
    other.focus()
    await userEvent.keyboard('{Escape}')
    await until(() => all('layout-picker').length === 0)
    expect(document.activeElement).toBe(other)
    other.remove()
  })

  it('Arrange… from a sidebar session\'s menu opens that session in the chosen zone', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    rightClick(row('Repo root session'))
    await until(() => all('context-menu-arrange').length > 0)
    await userEvent.click(page.getByTestId('context-menu-arrange'))
    await until(() => all('layout-picker').length > 0)
    await userEvent.click(must(all('layout-zone-main-right2-1')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'main-right2')
    expect(must(all('session-column')[0]).textContent).toContain('Repo root session')
  })

  it('the window layout button changes the layout without moving any session', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(must(within(must(all('layout-picker')[0]), 'layout-option-halves-v')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'halves-v')
    expect(must(all('session-column')[0]).textContent).toContain('Fix CSV export bug')
    expect(must(all('session-column')[1]).getAttribute('data-placeholder')).toBe('true')
  })

  it('there is one window layout button, on the pane at the top-right corner', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-grid'))
    await until(() => all('session-column').length === 4)
    expect(all('window-layout-button')).toHaveLength(1)
    expect(within(must(all('session-column')[1]), 'window-layout-button')).toHaveLength(1)
  })

  it('arrow keys move focus in the picker and Enter chooses the focused thumbnail', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await until(() => all('layout-picker').length > 0)
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard('{Enter}')
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'halves-h')
    expect(must(all('content')[0]).getAttribute('data-preset')).toBe('halves-h')
  })

  it('the picker marks the current layout and closes on Escape', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await until(() => all('layout-picker').length > 0)
    expect(must(all('layout-option-single')[0]).getAttribute('data-current')).toBe('true')
    await userEvent.keyboard('{Escape}')
    await until(() => all('layout-picker').length === 0)
  })

  it('a divider in the grid resizes the panes either side of it', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-grid'))
    await until(() => all('session-column').length === 4)
    const handle = box(page.getByTestId('row-resizer'))
    const before = must(all('session-column')[0]).getBoundingClientRect()
    await mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await mouse.down()
    await mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 + 80, 5)
    await mouse.up()
    const after = must(all('session-column')[0]).getBoundingClientRect()
    expect(after.height).toBeGreaterThan(before.height + 40)
  })

  it('UI-27: a divider is a keyboard-operable separator, not just a drag handle', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-grid'))
    await until(() => all('session-column').length === 4)

    const divider = page.getByTestId('row-resizer').element()
    expect(divider.getAttribute('role')).toBe('separator')
    expect(divider.getAttribute('aria-orientation')).toBe('horizontal')
    expect(divider.getAttribute('tabIndex')).not.toBe('-1')

    const before = must(all('session-column')[0]).getBoundingClientRect()
    divider.focus()
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.keyboard('{ArrowDown}')
    await until(() => must(all('session-column')[0]).getBoundingClientRect().height > before.height)
    // ArrowUp steps it back the other way.
    const grown = must(all('session-column')[0]).getBoundingClientRect().height
    await userEvent.keyboard('{ArrowUp}')
    await until(() => must(all('session-column')[0]).getBoundingClientRect().height < grown)
  })

  it('a scroll under a resting pointer puts the split button\'s picker back once it settles, not the row\'s card', async () => {
    await renderApp()
    const target = row('Add worktree switcher')
    const picker = await openPickerOn(must(within(target, 'split-session-button')[0]), target, 'Add worktree switcher', true)
    expect(picker.isConnected).toBe(true)
    expect(all('layout-picker')).toHaveLength(1)
  })

  it('closing the last tab in a pane steps the layout down', async () => {
    await renderApp()
    await openFromSidebar('Fix CSV export bug')
    const target = row('Add worktree switcher')
    const picker = await openPickerOn(must(within(target, 'split-session-button')[0]), target, 'Add worktree switcher')
    await userEvent.click(must(within(picker, 'layout-zone-halves-h-2')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'halves-h')

    const last = must(all('session-column')[all('session-column').length - 1])
    await userEvent.click(must(within(last, 'session-tab-close')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'single')
    expect(all('session-column')).toHaveLength(1)
  })

  it('a pane waiting to be filled offers the open tabs and recent sessions', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(sidebarSession('Add worktree switcher'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-halves-h'))
    await until(() => all('session-column').length === 2)

    const filler = must(within(must(all('session-column')[1]), 'pane-filler')[0])
    await until(() => within(filler, 'pane-filler-tab').length > 0)
    // The tab in front of the other pane is offered to move over.
    const fillerTab = within(filler, 'pane-filler-tab').find((el) => el.textContent?.includes('Add worktree switcher'))!
    await userEvent.click(fillerTab)
    await until(() => must(all('session-column')[1]).textContent?.includes('Add worktree switcher') === true)
    expect(within(must(all('session-column')[0]), 'session-tab')).toHaveLength(1)
  })

  it('a waiting pane opens a recent session, and its search narrows the list', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-halves-h'))
    await until(() => all('session-column').length === 2)

    const filler = must(within(must(all('session-column')[1]), 'pane-filler')[0])
    // Already open, so not offered as a session to open.
    expect(within(filler, 'pane-filler-session').filter((el) => el.textContent?.includes('Fix CSV export bug'))).toHaveLength(0)
    await userEvent.fill(must(within(filler, 'pane-filler-search')[0]), 'repo root')
    await until(() => within(filler, 'pane-filler-session').length === 1)
    await userEvent.click(must(within(filler, 'pane-filler-session')[0]))
    await until(() => must(all('session-column')[1]).textContent?.includes('Repo root session') === true)
    expect(must(all('session-column')[1]).getAttribute('data-placeholder')).toBe('false')
  })

  it('a filler does not offer a tab that is the only one in its pane, since moving it would empty the pane', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-halves-h'))
    await until(() => all('session-column').length === 2)

    const filler = must(within(must(all('session-column')[1]), 'pane-filler')[0])
    // Pane 1 has exactly one tab; moving it would empty pane 1, stepping the layout back down —
    // clicking it would appear to do nothing.
    expect(within(filler, 'pane-filler-tab').filter((el) => el.textContent?.includes('Fix CSV export bug'))).toHaveLength(0)

    // Give pane 1 a second tab: now moving either one leaves it non-empty, so both are safe to offer.
    await userEvent.click(sidebarSession('Add worktree switcher'))
    await until(() => within(filler, 'pane-filler-tab').filter((el) => el.textContent?.includes('Fix CSV export bug')).length === 1)
    expect(within(filler, 'pane-filler-tab').filter((el) => el.textContent?.includes('Add worktree switcher'))).toHaveLength(1)
  })

  it('a waiting pane can be closed, stepping the layout down', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await userEvent.click(page.getByTestId('window-layout-button'))
    await userEvent.click(page.getByTestId('layout-option-grid'))
    await until(() => all('session-column').length === 4)
    await userEvent.click(must(within(must(all('session-column')[3]), 'pane-filler-close')[0]))
    await until(() => must(all('content')[0]).getAttribute('data-preset') === 'main-right2')
    expect(all('session-column')).toHaveLength(3)
  })

  it('a hover-opened picker does not steal focus from the composer (UI-28)', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await expect.element(page.getByTestId('composer-input')).toBeVisible()
    await userEvent.click(page.getByTestId('composer-input'))
    expect(document.activeElement).toBe(page.getByTestId('composer-input').element())

    // The tab strip's split button opens the picker on hover ("rest here for layouts") — exactly
    // the gesture UI-28 is about: resting the pointer on it while typing must not move focus.
    await userEvent.hover(page.getByTestId('session-tab-split'))
    await until(() => all('layout-picker').length > 0, 2000)
    expect(document.activeElement).toBe(page.getByTestId('composer-input').element())

    // Leaving without picking anything (the picker unmounts via `scheduleClose`, not `onClose`)
    // must leave the composer focused too, not fall back to <body>.
    await userEvent.hover(page.getByTestId('session-title'))
    await until(() => all('layout-picker').length === 0, 2000)
    expect(document.activeElement).toBe(page.getByTestId('composer-input').element())
  })

  it('a click-opened picker does take focus, and gives it back on Escape', async () => {
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))

    // The layout tab button (no onClick of its own) opens straight from a click — a click already
    // focuses the button itself before React ever mounts the picker, so that (not the composer) is
    // what focus returns to.
    await userEvent.click(page.getByTestId('session-tab-layout'))
    await until(() => all('layout-picker').length > 0)
    expect(must(all('layout-picker')[0]).contains(document.activeElement)).toBe(true)

    await userEvent.keyboard('{Escape}')
    await until(() => all('layout-picker').length === 0)
    expect(document.activeElement).toBe(page.getByTestId('session-tab-layout').element())
  })
})
