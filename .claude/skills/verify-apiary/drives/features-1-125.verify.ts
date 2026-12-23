import { test, expect } from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApiary, importAll, relaunchApiary, sidebarSession, type Harness } from '../../../../tests/e2e/helpers'
import { note, shot } from './lib'

/**
 * What 1.121 to 1.125 added that a person can see: the joined front tab, the still mark for a session
 * with only a background command left, a folded pane's glow, Liquid Glass's Light, and the log's
 * line on where a window's memory is held.
 */

const CHAT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', 'tests/fixtures/fake-claude-chat.mjs')

const say = async (h: Harness, text: string): Promise<void> => {
  await h.page.getByTestId('composer-input').fill(text)
  await h.page.getByTestId('composer-input').press('Enter')
}

const openThemes = async (h: Harness): Promise<void> => {
  await expect(async () => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('apiary:open-settings-dialog') })
    await expect(h.page.getByTestId('settings-dialog')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await h.page.getByTestId('settings-nav-themes').click()
}

test('a background command leaves a still mark, and the front tab is joined to its page', async () => {
  const h = await launchApiary({ claudeBin: CHAT, realDefaultTheme: true, settings: { transcriptChat: true } })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    await say(h, 'background held')
    await expect(p.getByTestId('chat-status-tasks')).toContainText('1 background task running')
    const tab = p.getByTestId('session-tab')
    await expect(tab).toHaveAttribute('data-activity', 'background')
    await expect(p.getByTestId('chat-working')).toHaveCount(0)
    await expect(tab.locator('.status-dot[data-status="background"]')).toBeVisible()
    await expect(tab.locator('.session-tab-ring')).toHaveCount(0)
    await expect(p.getByTestId('active-tab-row').locator('[data-status="background"]').first()).toBeVisible()
    const joined = await tab.evaluate((el) => {
      const bar = el.closest('[role="tablist"]')?.parentElement ?? el
      return { tabBottom: el.getBoundingClientRect().bottom, barBottom: bar.getBoundingClientRect().bottom, front: getComputedStyle(el).getPropertyValue('--tab-front').trim(), background: getComputedStyle(el).backgroundColor }
    })
    note('joined-tab', joined)
    expect(Math.abs(joined.tabBottom - joined.barBottom)).toBeLessThanOrEqual(1)
    await shot(p, '1-background-mark')
    await say(h, '/report-back')
    await expect(p.getByTestId('chat-status-tasks')).toHaveCount(0)
    await expect(tab).not.toHaveAttribute('data-activity', 'background')
  } finally { await h.close() }
})

test('a folded pane glows while its session works, and stops with it', async () => {
  const h = await launchApiary({ claudeBin: CHAT, settings: { transcriptChat: true } })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Repo root session').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    await expect(async () => {
      await p.getByTestId('session-tab').last().hover()
      await p.getByTestId('session-tab-layout').last().hover()
      await expect(p.getByTestId('layout-picker')).toBeVisible({ timeout: 1000 })
    }).toPass()
    await p.getByTestId('layout-zone-halves-v-2').click()
    await expect(p.getByTestId('content')).toHaveAttribute('data-preset', 'halves-v')
    const column = p.getByTestId('session-column').last()
    await column.getByTestId('composer-input').fill('linger')
    await column.getByTestId('composer-input').press('Enter')
    await column.getByTestId('pane-collapse').click()
    await expect(column).toHaveAttribute('data-folded', 'true')
    await expect(column.getByTestId('session-card')).toHaveAttribute('data-glow', 'running')
    const beam = column.locator('.border-glow-beam')
    await expect(beam).toHaveCount(1)
    note('beam', await beam.evaluate((el) => el.getAnimations().map((a) => a.playState)))
    await shot(p, '2-folded-glow')
    await column.getByTestId('pane-collapse').click()
    await column.getByTestId('composer-input').fill('done')
    await column.getByTestId('composer-input').press('Enter')
    await expect(column.locator('.border-glow')).toHaveCount(0)
  } finally { await h.close() }
})

test('Light is kept over a restart, and the log says where a window holds its memory', async () => {
  test.setTimeout(180_000)
  const h = await launchApiary({ realDefaultTheme: true, settings: { diagnosticsEnabled: true } })
  try {
    await importAll(h.page)
    await openThemes(h)
    await h.page.getByTestId('theme-daylight').selectOption('night')
    await shot(h.page, '3-light-night')
    await relaunchApiary(h)
    await openThemes(h)
    await expect(h.page.getByTestId('theme-daylight')).toHaveValue('night')
    const logs = join(await h.app.evaluate(({ app }) => app.getPath('userData')), 'logs')
    const lines = (): string[] => !existsSync(logs) ? [] : readdirSync(logs)
      .flatMap((file) => readFileSync(join(logs, file), 'utf8').split('\n')).filter((line) => line.includes('renderer:memory'))
    await expect.poll(() => lines().length, { timeout: 90_000 }).toBeGreaterThan(0)
    note('memory-lines', lines())
    expect(lines()[0]).toMatch(/"pageHeldMb":\d/)
  } finally { await h.close() }
})
