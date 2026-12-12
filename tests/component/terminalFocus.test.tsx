import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { mouse, ptyWrites, until } from './helpers'

/**
 * A click anywhere on a terminal's pane gives it the keyboard. Until it has caught up, xterm is at
 * the snapshot's size rather than the pane's, and its rows sit at the bottom of the pane, so much of
 * the pane is the host around xterm; a click there used to land on the host and the keys typed
 * after it went nowhere.
 */
describe('clicking a terminal pane', () => {
  it('focuses the terminal even where xterm does not cover the pane, before it has caught up', async () => {
    const { fake } = await renderApp()
    // Held: the view stays catching up, at its first size, for the whole test.
    fake.override('ptySnapshot', () => new Promise<never>(() => {}))
    const toggle = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
      .find((t) => t.querySelector('.project-label')?.textContent === 'work-a')
    const button = toggle?.closest('[data-testid="project-group"]')
      ?.querySelector<HTMLElement>('[data-testid="new-session-button"]')
    if (button === null || button === undefined) throw new Error('no new-session-button on work-a')
    await userEvent.click(button)
    await expect.element(page.getByTestId('terminal-session')).toBeVisible()
    await until(() => fake.callsTo('ptySnapshot').length > 0)
    ;(document.activeElement as HTMLElement | null)?.blur()

    const host = page.getByTestId('terminal-session').element().getBoundingClientRect()
    const screenEl = page.getByTestId('terminal-session').element().querySelector('.xterm-screen')
    if (screenEl === null) throw new Error('no xterm screen')
    const xterm = screenEl.getBoundingClientRect()
    // A point in the pane that xterm's screen does not cover: above its bottom-anchored rows.
    const x = host.x + 8
    const y = host.y + 4
    expect(y < xterm.top || x < xterm.left || x > xterm.right).toBe(true)

    await mouse.move(x, y)
    await mouse.down()
    await mouse.up()
    await until(() => document.activeElement?.classList.contains('xterm-helper-textarea') === true)
    await userEvent.keyboard('z')
    await until(() => ptyWrites(fake).includes('z'))
  })
})
