/**
 * Server-side commands for the component tests, run by Vitest in Node against the Playwright page
 * that hosts the test iframe. Browser mode's `userEvent` has no raw pointer: these give the tests
 * that drag a divider or trace a path across a row the real mouse, at page coordinates the test
 * computed from `getBoundingClientRect` inside the iframe.
 */
import type { Page } from 'playwright'
import type { BrowserCommand } from 'vitest/node'

type MouseAction = 'move' | 'down' | 'up' | 'wheel'

export const mouse: BrowserCommand<[action: MouseAction, x?: number, y?: number, steps?: number]> = async (ctx, action, x = 0, y = 0, steps = 1) => {
  if (ctx.provider.name !== 'playwright') throw new Error('mouse needs the Playwright provider')
  const page = (ctx as unknown as { page: Page }).page
  if (action === 'move') {
    const offset = await testIframeBox(page)
    await page.mouse.move(offset.x + x, offset.y + y, { steps })
  } else if (action === 'down') await page.mouse.down()
  else if (action === 'up') await page.mouse.up()
  else await page.mouse.wheel(x, y)
}

/**
 * Where the test iframe sits on the page. Not `ctx.frame()`: it looks the frame up by name, so while
 * the previous file's iframe is being removed it can hand back that one ("Frame has been detached"),
 * gives up after one second, and takes any frame that attaches meanwhile; under load each failed a
 * renderApp's first `mouse.move`. Vitest removes the old iframe and appends the new one, so the
 * last `data-vitest` iframe is the caller's, and a locator re-resolves and waits instead of holding
 * a handle.
 */
async function testIframeBox(page: Page): Promise<{ x: number; y: number }> {
  return (await page.locator('iframe[data-vitest="true"]').last().boundingBox({ timeout: 10_000 })) ?? { x: 0, y: 0 }
}

/**
 * Sets `prefers-reduced-motion` on the real page hosting the test iframe (UI-29), so a component
 * test can assert what CSS actually does under it rather than trusting the rule was written
 * correctly. `'no-preference'` restores the default. The emulation is page-wide and outlives the
 * test that set it, so every caller resets it in an `afterEach`. (Playwright's own `null` — "no
 * emulation" — is not used here: passed across the browser-command RPC it arrives as an argument
 * vitest's own serialisation trips over.)
 */
export const emulateMedia: BrowserCommand<[reduceMotion: 'reduce' | 'no-preference']> = async (ctx, reduceMotion) => {
  if (ctx.provider.name !== 'playwright') throw new Error('emulateMedia needs the Playwright provider')
  const page = (ctx as unknown as { page: Page }).page
  await page.emulateMedia({ reducedMotion: reduceMotion })
}
