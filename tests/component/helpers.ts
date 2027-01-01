/**
 * The component-test counterparts of tests/e2e/helpers.ts's DOM helpers, so a test moved down a
 * layer reads the same as it did.
 */
import { commands, page, userEvent, type Locator } from 'vitest/browser'
import { expect } from 'vitest'
import type { FakeApiary } from './fakeApiary'
import { must } from './must'

/**
 * A session's row in the sidebar's folder tree, by its exact title. The same title can also be
 * listed above the tree (Active, Pinned, Recent), and whether the Active row has appeared yet
 * depends on timing: a plain text query then matched two rows now and then, and the click failed
 * strict mode (the `renameSession` flake). The tree is drawn last, so its row is the last match.
 */
export function sidebarSession(title: string): Locator {
  return page.getByTestId('sidebar').getByText(title, { exact: true }).last()
}

/**
 * Opens a session by searching for it, the way a person reaches one the tree leaves out (its
 * folder is gone, or it is old), and clears the search again.
 */
export async function openBySearch(title: string): Promise<void> {
  await userEvent.fill(page.getByTestId('search-input'), title)
  await until(() => sessionRows(title).length > 0)
  await userEvent.click(sidebarSession(title))
  await userEvent.fill(page.getByTestId('search-input'), '')
}

/** Every session row (tree, Pinned, Recent — not Active) whose text contains `title`. */
export function sessionRows(title: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid="session-item"]')]
    .filter((el) => el.textContent?.includes(title) === true)
}

/**
 * The first session row for `title`, once there is one. An element, not a locator: `userEvent`
 * takes either, and a locator made from an element becomes a query by accessible name, which
 * changes under a hover (the row's age gives way to its buttons).
 */
export async function sessionRow(title: string): Promise<HTMLElement> {
  await until(() => sessionRows(title).length > 0)
  return must(sessionRows(title)[0])
}

/**
 * Hovers `el` once it has stopped moving. Opening a session adds it to the Active section, which
 * slides every sidebar row down; on a busy machine that slide was still running when a test hovered
 * the next row, the pointer ended up over another row, the row's hover-revealed button hid again,
 * and the click on it waited out the whole test timeout (appPropStability, paneLayouts: every
 * parallel agent run in 1.41-1.44).
 */
export async function hoverWhenStill(el: Element): Promise<void> {
  await settled(() => {
    const r = el.getBoundingClientRect()
    return `${r.x},${r.y},${r.width},${r.height}`
  })
  await userEvent.hover(el)
}

/**
 * Hovers a session row and clicks one of its hover-revealed buttons (pin, split, remove, note).
 * Hover, see the button, click: all three again if the row moved or re-rendered in between, which
 * hides the button until the pointer moves again. A button that never shows still fails. A press
 * that got through is never made twice: on a slow machine the click can run out of time after the
 * button took it, and what it opened then covers the row.
 */
export async function clickRowAction(title: string, testId: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const row = await sessionRow(title)
    const wrap = row.closest<HTMLElement>('.session-row-wrap') ?? row
    const button = wrap.querySelector(`[data-testid="${testId}"]`)
    if (!(button instanceof HTMLElement)) throw new Error(`No ${testId} on the row "${title}"`)
    let pressed = false
    const press = (): void => { pressed = true }
    button.addEventListener('click', press, { once: true, capture: true })
    try {
      await hoverWhenStill(wrap)
      await until(() => button.checkVisibility({ visibilityProperty: true, opacityProperty: true }), 1000)
      await userEvent.click(button, { timeout: 2000 })
      return
    } catch (e) {
      if (pressed) return
      if (attempt === 4) throw e
    } finally {
      button.removeEventListener('click', press, { capture: true })
    }
  }
}

/**
 * Clicks a pet where it stands. Pets walk of their own accord, and with their transitions off
 * (setup.ts) a walk is a jump: never click one with `force`, which skips Playwright's check that the
 * press lands on the pet, and the click goes to the bare status bar.
 */
export function clickPet(button: 'left' | 'right' = 'left'): Promise<void> {
  return userEvent.click(page.getByTestId('pet'), { button })
}

/** The element's box, as `getBoundingClientRect` reports it — for the geometry checks. */
export function box(locator: Locator): DOMRect {
  return locator.element().getBoundingClientRect()
}

/** The real mouse, at coordinates inside the test page (see commands.ts). */
export const mouse = {
  move: (x: number, y: number, steps = 1) => commands.mouse('move', x, y, steps),
  down: () => commands.mouse('down'),
  up: () => commands.mouse('up'),
  wheel: (dx: number, dy: number) => commands.mouse('wheel', dx, dy),
}

/** Drags from the centre of `from` by (dx, dy), in steps, with the real mouse. */
export async function drag(from: Element, dx: number, dy: number, steps = 6): Promise<void> {
  const r = from.getBoundingClientRect()
  const x = r.x + r.width / 2
  const y = r.y + r.height / 2
  await mouse.move(x, y)
  await mouse.down()
  await mouse.move(x + dx, y + dy, steps)
  await mouse.up()
}

/** Waits until `check` holds, as Playwright's `expect.poll` does. */
export async function until(check: () => boolean | Promise<boolean>, timeout = 8000): Promise<void> {
  await expect.poll(check, { timeout }).toBe(true)
}

/** Asserts `check` holds for the whole of `ms` — for "nothing happens" assertions; see `fixtures/stays.ts`. */
export { stays } from '../fixtures/stays'

/** Resolves after `n` animation frames: React has committed what a handler set in motion. */
export async function nextFrames(n = 1): Promise<void> {
  for (let i = 0; i < n; i++) await new Promise<void>((resolve) => { requestAnimationFrame(() => { resolve() }) })
}

/**
 * Resolves once `read()` has returned the same thing for `frames` animation frames in a row: a
 * transition or a refit has finished and the geometry is safe to measure. Rejects after `timeout`.
 */
export async function settled(read: () => string, frames = 3, timeout = 3000): Promise<void> {
  const deadline = Date.now() + timeout
  let last = read()
  let same = 0
  while (same < frames) {
    if (Date.now() > deadline) throw new Error('Expected the layout to settle, but it kept changing')
    await nextFrames(1)
    const now = read()
    same = now === last ? same + 1 : 0
    last = now
  }
}

/**
 * Waits until every animation that ends has ended on `on`, and is drawn so. Not by `Animation.finished`: when a
 * starved machine draws no frame for an animation's whole length, that resolves with the element still where the
 * animation began.
 */
export async function animationsDone(on: Element | Document): Promise<void> {
  await until(() => !on.getAnimations().some((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)))
}

/** Starts a new Claude session in work-a and returns its pty id, with its terminal focused. */
export async function openClaudeTerminal(fake: FakeApiary): Promise<string> {
  const toggle = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === 'work-a')
  const button = toggle?.closest('[data-testid="project-group"]')
    ?.querySelector<HTMLElement>('[data-testid="new-session-button"]')
  if (button === null || button === undefined) throw new Error('no new-session-button on work-a')
  await userEvent.click(button)
  await expect.element(page.getByTestId('terminal-session')).toBeVisible()
  await until(() => fake.callsTo('ptySnapshot').length > 0)
  const ptyId = must(fake.callsTo('ptySnapshot')[0])[0] as string
  await userEvent.click(page.getByTestId('terminal-session'))
  return ptyId
}

/** The text each `ptyWrite` sent to the pty, in order. */
export const ptyWrites = (fake: FakeApiary): string[] => fake.callsTo('ptyWrite').map((args) => args[1] as string)

/** Opens the menu of the "+" on the sidebar folder labelled so. */
export async function openFolderPlus(label: string): Promise<void> {
  const plus = (): HTMLElement | null => [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === label)
    ?.closest('[data-testid="project-group"]')?.querySelector<HTMLElement>('[data-testid="new-session-button"]') ?? null
  await until(() => plus()?.getAttribute('aria-haspopup') === 'menu')
  await userEvent.click(must(plus()))
  await expect.element(page.getByTestId('new-in-folder-menu')).toBeVisible()
}

export async function openWorktreeDialog(label: string): Promise<void> {
  await openFolderPlus(label)
  await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
  await expect.element(page.getByTestId('new-worktree-dialog')).toBeVisible()
}
