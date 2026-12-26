import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { closeProviderSwitch } from '../../src/renderer/state/providerSwitchStore'
import { nextFrames } from './helpers'
import { must } from './must'
import { LONG_STATES, openState, renderLong } from './longTextSetup'

/**
 * Whatever name arrives, a popup stays a sane size and its answers stay on screen: in a small
 * window, with a 3,000-character title that no cap in main has touched.
 */
afterEach(async () => {
  closeProviderSwitch()
  await page.viewport(1400, 900)
})

describe('a popup given a very long name', () => {
  for (const state of LONG_STATES) {
    it(`${state.name}: inside the window, no wider than it need be, its buttons in reach`, async () => {
      await page.viewport(900, 420)
      await renderLong(state.live)
      const popup = must(await openState(state))
      await nextFrames(3)
      const box = popup.getBoundingClientRect()
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(window.innerWidth)
      expect(box.bottom).toBeLessThanOrEqual(window.innerHeight)
      expect(box.width).toBeLessThanOrEqual(640)
      for (const button of popup.querySelectorAll<HTMLElement>('.modal-actions button, .notification-actions button')) {
        const b = button.getBoundingClientRect()
        const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        expect(at === button || button.contains(at), `“${button.textContent}” is where a click reaches it`).toBe(true)
      }
    })
  }
})
