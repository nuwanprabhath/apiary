import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { launchApiary, importAll, relaunchApiary, sidebarSession } from '../../../../tests/e2e/helpers'
import { FAKE_PROVIDER_SETTINGS } from '../../../../tests/fixtures/fakeProviders'
import { note, shot } from './lib'

/** Google Antigravity as a second agent, on the fakes: switched on by hand, a chat, a terminal, a restart. */
const FAKE_CLAUDE = fileURLToPath(new URL('../../../../tests/fixtures/fake-claude-chat.mjs', import.meta.url))

test('Antigravity shows nowhere until it is switched on, then in "+", the tabs and the composer', async () => {
  const h = await launchApiary({
    claudeBin: FAKE_CLAUDE,
    settings: { transcriptChat: true, providers: FAKE_PROVIDER_SETTINGS },
    extraEnv: { FAKE_AGY_SAMPLE: 'permission-allow-deny-command' },
  })
  const p = h.page
  const plus = p.locator('li[data-testid="project-group"]:has(> div > button[data-testid="project-toggle"] .project-label:text-is("work-a"))').getByTestId('new-session-button')
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    await expect(p.getByTestId('chat-timeline')).toBeVisible()
    await expect(p.locator('.provider-badge')).toHaveCount(0)
    await expect(p.getByTestId('composer-agent')).toHaveCount(0)
    await shot(p, '1-off')

    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('apiary:open-settings-dialog') })
    await p.getByTestId('settings-nav-providers').click()
    await expect(p.getByTestId('provider-state-antigravity')).toBeVisible()
    await expect(p.getByTestId('provider-switch-codex')).toBeDisabled()
    await p.getByTestId('provider-switch-antigravity').click()
    await expect(p.getByTestId('provider-state-antigravity')).toContainText('Ready')
    await shot(p, '2-switched-on')
    await p.keyboard.press('Escape')
    await expect(p.getByTestId('settings-dialog')).toHaveCount(0)
    await expect(p.getByTestId('session-tab').locator('.provider-badge[data-provider="claude"]')).toBeVisible()

    await plus.click()
    await shot(p, '3-plus-menu')
    await p.getByRole('menuitem', { name: 'New Antigravity session here' }).click()
    await expect(p.getByTestId('terminal-session').last()).toContainText('Antigravity CLI')
    await expect(p.getByTestId('session-tab')).toHaveCount(2)
    await expect(p.getByTestId('session-tab').locator('.provider-badge[data-provider="antigravity"]')).toBeVisible()
    await shot(p, '4-terminal')

    // Nothing was typed in it, so it has no session to come back as.
    await relaunchApiary(h)
    await expect(h.page.getByTestId('session-tab')).toHaveCount(1)
    await expect(h.page.getByTestId('session-tab')).toContainText('Fix CSV export bug')
    note('tabs-after-restart', await h.page.getByTestId('session-tab').allInnerTexts())
    await shot(h.page, '5-after-restart')
  } finally { await h.close() }
})
