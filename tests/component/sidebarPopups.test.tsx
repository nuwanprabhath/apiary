import { describe, it, expect } from 'vitest'
import { HOVER_DELAY_MS } from '../../src/renderer/ui/HoverCard'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { nextFrames, sidebarSession, sessionRow, mouse, stays, until } from './helpers'
import { FIXTURE_SESSIONS } from './fakeApiary'
import { must } from './must'

/** The row wrapper holding a session — where its hover-only action buttons live. */
async function rowWrap(title: string): Promise<HTMLElement> {
  const row = await sessionRow(title)
  return row.closest<HTMLElement>('.session-row-wrap') ?? row
}

/**
 * The sidebar's hover popups: that they appear, and — the part that kept going wrong — that they
 * go away again.
 *
 * A hover popup is opened by one event and closed by another, and the closing one is the fragile
 * half. `useHoverCard` deliberately swallows a `mouseleave` when it believes the row moved rather
 * than the pointer, which is right for a reflowing sidebar and catastrophic when the belief is
 * wrong: the only event that would have dismissed the popup is gone, and it sits on screen
 * ignoring every click. These tests are about the dismissal, not the appearance.
 */
describe('sidebarPopups', () => {
  it('the layout picker closes when the pointer moves away from it', async () => {
    await renderApp()
    const wrap = await rowWrap('Fix CSV export bug')
    await userEvent.hover(wrap)
    const button = wrap.querySelector('[data-testid="split-session-button"]') as HTMLElement
    await userEvent.hover(button)
    await until(() => page.getByTestId('layout-picker').elements().length === 1)

    // Somewhere that is neither the button nor the picker. Moving in steps so intermediate
    // mousemove events fire the way they do for a real pointer.
    await mouse.move(900, 700, 10)
    await until(() => page.getByTestId('layout-picker').elements().length === 0)
    expect(page.getByTestId('layout-picker').elements()).toHaveLength(0)
  })

  it.each(['before it opened', 'as it closed'])('a layout picker opened with a click and put away with Escape stays away, though the tabs scrolled %s', async (when) => {
    const pickers = (): number => page.getByTestId('layout-picker').elements().length
    // What bringing a tab into view does: a scroll asks, once settled, for whatever is under the pointer.
    const scroll = (): void => { document.dispatchEvent(new Event('scroll')) }
    await renderApp()
    await userEvent.click(await sessionRow('Fix CSV export bug'))
    await userEvent.hover(page.getByTestId('session-tab'))
    const button = page.getByTestId('session-tab-layout')
    await userEvent.hover(button)
    if (when === 'before it opened') scroll()
    await userEvent.click(button)
    await until(() => pickers() === 1)
    await userEvent.keyboard('{Escape}')
    await until(() => pickers() === 0)
    if (when === 'as it closed') scroll()
    // Past the check that follows a settled scroll.
    await stays(() => pickers() === 0, 2 * HOVER_DELAY_MS + 300, 'the picker to stay closed')
  })

  /** Hovers the folder's row, and slides the whole tree down the moment the pointer is on it, as a session joining Active does. */
  async function hoverAsTheTreeSlides(by: number): Promise<void> {
    const row = must([...document.querySelectorAll<HTMLElement>('.project-row-wrap')].find((r) => r.textContent.includes('work-a')))
    const tree = must(row.closest<HTMLElement>('[role="tree"]'))
    row.addEventListener('mouseenter', () => { tree.style.marginTop = `${String(by)}px` }, { once: true })
    const r = row.getBoundingClientRect()
    await mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  }
  const folderCards = (): number => page.getByTestId('folder-hover-card').elements().length

  it('no card opens for a row the pointer has left, though the row moved while the pointer was on it', async () => {
    await renderApp()
    await hoverAsTheTreeSlides(6)
    await mouse.move(900, 700, 4)
    // On a slow machine it may have opened before the pointer left.
    await until(() => folderCards() === 0)
    await stays(() => folderCards() === 0, 2 * HOVER_DELAY_MS, 'no card')
  })

  it('a row that slides from under a pointer that rests still shows its card', async () => {
    await renderApp()
    await hoverAsTheTreeSlides(60)
    await expect.poll(folderCards).toBe(1)
  })

  it('the row hover card gives way to the layout picker rather than overlapping it', async () => {
    await renderApp()
    const wrap = await rowWrap('Fix CSV export bug')
    await userEvent.hover(wrap)
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)

    const button = wrap.querySelector('[data-testid="split-session-button"]') as HTMLElement
    await userEvent.hover(button)
    await until(() => page.getByTestId('layout-picker').elements().length === 1)
    expect(page.getByTestId('session-hover-card').elements()).toHaveLength(0)
  })

  it('a session titled with a whole long prompt shows at most three lines of it in the hover card', async () => {
    const prompt = 'Nightly pipeline check for the dev branch. '.repeat(40)
    await renderApp({ sessions: [{ sessionId: 'long-prompt', title: prompt, projectPath: '/fixture/repo-c' }] })
    await userEvent.hover(sidebarSession(prompt.trim()))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)
    const title = (page.getByTestId('session-hover-card').element() as HTMLElement).querySelector<HTMLElement>('.hover-card-title')
    expect(title).not.toBeNull()
    const lineHeight = parseFloat(getComputedStyle(title as HTMLElement).lineHeight)
    expect((title as HTMLElement).getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight * 3 + 1)
  })

  it('the hover card closes when the pointer moves off the row', async () => {
    await renderApp()
    await userEvent.hover(sidebarSession('Fix CSV export bug'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)

    await mouse.move(900, 700, 10)
    await until(() => page.getByTestId('session-hover-card').elements().length === 0)
    expect(page.getByTestId('session-hover-card').elements()).toHaveLength(0)
  })

  it('scrolling under a still pointer leaves no trail of hover cards', async () => {
    // A sidebar long enough to scroll. The default fixture has four sessions and no overflow, so
    // the wheel does nothing at all and the test passes without ever reaching the bug.
    await renderApp({
      sessions: [...FIXTURE_SESSIONS, ...Array.from({ length: 60 }, (_, i) => ({
        sessionId: `5c001100-0000-4000-8000-${String(i).padStart(12, '0')}`,
        title: `Scrollable session number ${String(i)}`,
        projectPath: '/fixture/work-a',
      }))],
    })

    // Scrolling drags rows past a pointer that never moves. Every row that passes under it fires
    // `mouseenter`, and every one of those rows has also *moved* by the time its `mouseleave`
    // arrives — which is precisely the condition `useHoverCard` reads as "the row moved, the
    // pointer did not" and swallows. So each card opens and none of them can close, and the
    // sidebar ends up wearing a stack of them.
    //
    // One card surviving a scroll would be defensible. Several at once is the bug.
    const row = await sessionRow('Scrollable session number 5')
    await userEvent.hover(row)
    const r = row.getBoundingClientRect()
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2

    // Back to the top, so the scroll below has the whole list to travel through and drags a long
    // run of rows under the pointer. Starting from wherever `hover()` happened to leave it reaches
    // the end of the list after a notch or two and never produces enough boundary events to stack
    // anything up — which is how an earlier version of this test passed against the bug.
    const list = page.getByTestId('sidebar-list').element()
    list.scrollTop = 0
    list.dispatchEvent(new Event('scroll', { bubbles: true }))
    // Lets the scroll-reset's own re-render commit before the pointer starts moving, so the drag
    // below isn't itself the thing racing a pending re-render.
    await nextFrames(2)
    await mouse.move(cx, cy)

    // Scroll with the pointer over the list. The 1px drift stands in for a hand resting on a
    // trackpad: it is what makes Chromium recompute which row is underneath, dispatching the
    // boundary events that arm each row's card in turn. Sampling between notches catches the
    // overlap, where the card being left has not closed yet and the next has already opened.
    for (let i = 0; i < 12; i++) {
      list.scrollTop += 90
      list.dispatchEvent(new Event('scroll', { bubbles: true }))
      await mouse.move(cx + (i % 2), cy)
      // Sampling the hover-card count between wheel notches is the mechanism this test uses to
      // catch the overlap window; the first sample with two cards open fails it.
      await stays(() => page.getByTestId('session-hover-card').elements().length <= 1, 60, 'at most one hover card during a scroll')
    }

    // And the suppression is a debounce, not an off switch: once the list stops, hovering a row
    // still produces its card. Named rather than inferred from where the pointer happened to land —
    // after this much scrolling that point may be past the end of the list entirely.
    await userEvent.hover(await sessionRow('Scrollable session number 40'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)
  })

  it('the layout picker opens beside its button, not in the window corner', async () => {
    // The reported sighting was a picker parked at the top-left of the window, nowhere near the
    // button that opened it. A detached or hidden element returns an all-zero rect from
    // `getBoundingClientRect`, and the placement maths clamps that to the 8px margin — the corner.
    // Anchoring is also what makes the popup reachable: it has to sit where the pointer can travel
    // to it without crossing the rows underneath.
    await renderApp()
    const wrap = await rowWrap('Fix CSV export bug')
    await userEvent.hover(wrap)
    const button = wrap.querySelector('[data-testid="split-session-button"]') as HTMLElement
    await userEvent.hover(button)
    await until(() => page.getByTestId('layout-picker').elements().length === 1)

    const anchor = button.getBoundingClientRect()
    const pickerBox = page.getByTestId('layout-picker').element().getBoundingClientRect()

    // Beside the button, not below it: a picker directly underneath means the pointer crosses the
    // next session row on its way there, and that row's own hover card steals the gesture.
    expect(pickerBox.x).toBeGreaterThanOrEqual(anchor.x + anchor.width - 1)
    // Vertically aligned with the button rather than flung to the top of the screen.
    expect(Math.abs(pickerBox.y - anchor.y)).toBeLessThan(200)
  })

  it('a card is not opened by something scrolling after the pointer has left the window', async () => {
    // Reported from Ubuntu: a session's card appeared beside the sidebar with the mouse nowhere
    // near it. Any scroll in the window — a transcript following Claude's reply — used to end in
    // opening the card of whatever row sat under the pointer's last known position, long after
    // the pointer had gone to another window.
    await renderApp()
    await userEvent.hover(sidebarSession('Fix CSV export bug'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)

    // The pointer leaves the window: Chromium fires mouseleave on the root element.
    document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 0)

    const elsewhere = document.createElement('div')
    document.body.append(elsewhere)
    try {
      elsewhere.dispatchEvent(new Event('scroll'))
      document.dispatchEvent(new Event('scroll'))
      // Past the settle check (SCROLL_QUIET_MS + HOVER_DELAY_MS), the point where it reopened.
      await stays(() => page.getByTestId('session-hover-card').elements().length === 0, 800, 'no hover card to reopen')
    } finally {
      elsewhere.remove()
    }
  })

  it('a card being read stays open while another part of the window scrolls', async () => {
    await renderApp()
    await userEvent.hover(sidebarSession('Fix CSV export bug'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)

    const transcript = document.createElement('div')
    document.body.append(transcript)
    try {
      transcript.dispatchEvent(new Event('scroll'))
      // Closing and then reopening a moment later (what it used to do) is the flicker this is about.
      await stays(() => page.getByTestId('session-hover-card').elements().length === 1, 50, 'the card to stay open')
    } finally {
      transcript.remove()
    }
  })

  it('the hover card sits beside the list, so the next row can still be seen and hovered', async () => {
    // Reported: the card opened below its row and covered the next few sessions, so you could
    // neither read them nor move the pointer onto the next one without first backing out.
    await renderApp()
    const wrap = await rowWrap('Fix CSV export bug')
    await userEvent.hover(sidebarSession('Fix CSV export bug'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)

    const rowBox = wrap.getBoundingClientRect()
    const cardBox = page.getByTestId('session-hover-card').element().getBoundingClientRect()
    // Out past the row's right-hand edge: nothing in the list is underneath it.
    expect(cardBox.x).toBeGreaterThanOrEqual(rowBox.x + rowBox.width)

    // And the next session is reachable straight down, opening its own card in place of this one.
    await userEvent.hover(sidebarSession('Add worktree switcher'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)
    await expect.element(page.getByTestId('session-hover-card')).toMatchTextContent('Add worktree switcher')
  })

  it('clicking a session opens it without its card coming up under the still pointer', async () => {
    // Opening a session adds it to the Active section, which moves every row below under a pointer
    // that has not moved; the browser counts the row now under it as entered. Its card came up over
    // the pane the person was reaching for (the release checks failed on it: a card over the
    // transcript took the click meant for an image).
    await renderApp()
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await stays(() => page.getByTestId('session-hover-card').elements().length === 0, HOVER_DELAY_MS + 400, 'no card after the click')
  })

  it('the pointer can travel from a row to its card and use it', async () => {
    // Beside the row means a horizontal move reaches the card; it must survive the crossing.
    await renderApp()
    await userEvent.hover(sidebarSession('Fix CSV export bug'))
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)

    const cardBox = page.getByTestId('session-hover-card').element().getBoundingClientRect()
    const rowBox = sidebarSession('Fix CSV export bug').element().getBoundingClientRect()
    // Along the row to its edge, then over the gap in one move. Twelve steps across the gap took
    // longer than the 160 ms grace on a busy machine (each test mouse step is a round trip), which
    // no real hand needs: the card closed under a pointer that was still on its way.
    await mouse.move(rowBox.right - 4, rowBox.y + rowBox.height / 2, 6)
    await mouse.move(cardBox.x + 20, cardBox.y + 12, 1)
    // Proving the card survives the crossing rather than closing a moment after the move completes.
    await stays(() => page.getByTestId('session-hover-card').elements().length === 1, 400, 'the card to survive the crossing')
    await expect.element(page.getByTestId('session-hover-card')).toBeVisible()
    await expect.element(page.getByTestId('session-hover-card')).toMatchTextContent('Fix CSV export bug')
  })

  it('the layout picker survives a slow trip across the row to reach it', async () => {
    // Reported: moving from the layout button to its picker, the pointer passed over the row's
    // other buttons, and the picker vanished unless the move was very fast. Paused in between for
    // longer than the grace period, it must still be there.
    await renderApp()
    const wrap = await rowWrap('Fix CSV export bug')
    await userEvent.hover(wrap)
    const button = wrap.querySelector('[data-testid="split-session-button"]') as HTMLElement
    await userEvent.hover(button)
    await until(() => page.getByTestId('layout-picker').elements().length === 1)

    const b = button.getBoundingClientRect()
    const p = page.getByTestId('layout-picker').element().getBoundingClientRect()
    const r = wrap.getBoundingClientRect()
    // A point on the row, past the button, short of the picker.
    const midX = Math.min(b.x + b.width + 2, p.x - 1)
    await mouse.move(midX, b.y + b.height / 2, 8)
    // Pausing mid-crossing longer than the grace period is the point of this test.
    await stays(() => page.getByTestId('layout-picker').elements().length === 1, 500, 'the picker to outlast the grace period')
    await expect.element(page.getByTestId('layout-picker')).toBeVisible()

    await mouse.move(p.x + p.width / 2, p.y + p.height / 2, 8)
    await expect.element(page.getByTestId('layout-picker')).toBeVisible()
    await mouse.move(r.x + r.width / 2, r.y + 300, 8)
    await until(() => page.getByTestId('layout-picker').elements().length === 0)
  })

  it('UI-26: Tab-ing onto a session row opens its hover card, so a keyboard user can reach it', async () => {
    // Before this, the card opened only on `mouseenter` — a keyboard user could never see a
    // session's path, branch, note or "Open in VS Code" action at all.
    await renderApp()
    const row = await sessionRow('Fix CSV export bug')
    row.focus()
    await until(() => page.getByTestId('session-hover-card').elements().length === 1)
    expect(page.getByTestId('session-hover-card').element().getAttribute('role')).toBe('dialog')

    // Tabbing on into the card's own first button must not close it — the card and the row are one
    // focus region, the same as they are one hover region. The card is portalled to `document.body`
    // (only React-tree-adjacent to the row, not DOM-adjacent), so it is found from the document.
    const copyPath = document.querySelector('[data-testid="hover-card-copy-path"]') as HTMLElement
    copyPath.focus()
    await stays(() => page.getByTestId('session-hover-card').elements().length === 1, 250, 'the card to stay open while focus moves inside it')
    await expect.element(page.getByTestId('session-hover-card')).toBeVisible()

    // Tabbing away from the row and its card entirely closes it. `document.body` has no `tabindex`
    // so `.focus()` on it is a no-op in some browsers; `.blur()` on the currently-focused element is
    // what actually fires the `blur` this is testing.
    copyPath.blur()
    await until(() => page.getByTestId('session-hover-card').elements().length === 0)
  })
})
