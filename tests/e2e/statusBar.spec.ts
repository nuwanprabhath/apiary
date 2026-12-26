import { test, expect } from '@playwright/test'
import { launchApiary, relaunchApiary, type Harness } from './helpers'

/**
 * The status bar's real wiring: main starts the Claude usage plugin and the window draws what it
 * says. A fresh profile is in privacy mode, which holds the meter, so no `claude` is started here:
 * the item says so and leads to where it is allowed.
 */

let h: Harness

test.beforeEach(async () => { h = await launchApiary({ settings: { plugins: { 'claude-usage': true } } }) })

test.afterEach(async () => { await h.close() })

test('privacy mode holds Claude usage: the item leads to Settings, Privacy, and the plugin has its settings on Claude’s page', async () => {
  const usage = h.page.getByTestId('status-item-claude-usage-usage')
  await expect(usage).toHaveText(/Claude usage: allow in Settings/)
  await expect(h.page.getByTestId('status-item-claude-usage-refresh')).toHaveCount(0)
  await usage.click()
  await expect(h.page.getByTestId('privacy-row-claudeUsage')).toBeVisible()
  await h.page.getByTestId('settings-cancel').click()

  await h.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog')
  })
  await h.page.getByTestId('settings-nav-provider-claude').click()
  await expect(h.page.getByTestId('plugin-claude-usage')).toBeVisible()
  await expect(h.page.getByTestId('plugin-claude-usage')).toContainText('Refresh every (minutes)')
})

test('switching the plugin off in Settings takes the meter off the bar', async () => {
  const usage = h.page.getByTestId('status-item-claude-usage-usage')
  await expect(usage).toBeVisible()
  await h.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog')
  })
  await h.page.getByTestId('settings-nav-provider-claude').click()
  await h.page.getByTestId('setting-plugin-claude-usage').uncheck()
  await expect(h.page.getByTestId('setting-plugin-claude-usage')).not.toBeChecked()
  await h.page.getByTestId('settings-save').click()
  await expect(usage).toHaveCount(0)
})

test('the status bar runs the whole width of the window along its bottom edge, under the sidebar too', async () => {
  await expect(h.page.getByTestId('status-bar')).toBeVisible()
  const box = await h.page.evaluate(() => {
    const bar = document.querySelector('[data-testid="status-bar"]')!.getBoundingClientRect()
    const sidebar = document.querySelector('[data-testid="sidebar"]')!.getBoundingClientRect()
    return { left: bar.left, right: bar.right, bottom: bar.bottom, top: bar.top, sidebarBottom: sidebar.bottom, width: window.innerWidth, height: window.innerHeight }
  })
  expect(box.left).toBe(0)
  expect(box.right).toBe(box.width)
  expect(Math.abs(box.bottom - box.height)).toBeLessThanOrEqual(1)
  expect(box.sidebarBottom).toBeLessThanOrEqual(box.top)
})

test('right-click the bar, choose Tall: the bar is 52 px, and still 52 px after a relaunch', async () => {
  await h.page.getByTestId('status-bar-floor').click({ button: 'right' })
  await h.page.getByTestId('context-menu-tall').click()
  const height = (): Promise<number> => h.page.evaluate(() => document.querySelector('[data-testid="status-bar"]')!.getBoundingClientRect().height)
  await expect.poll(height).toBe(52)
  await relaunchApiary(h)
  await expect(h.page.getByTestId('status-bar')).toHaveAttribute('data-size', 'tall')
  await expect.poll(height).toBe(52)
})
