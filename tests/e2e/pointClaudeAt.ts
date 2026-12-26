import { expect } from '@playwright/test'
import type { Harness } from './helpers'

/** Types the path of `claude` into Settings → Claude, as a person does, and closes the dialog once it is saved. */
export async function pointClaudeAt(h: Harness, script: string): Promise<void> {
  await h.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog')
  })
  await h.page.getByTestId('settings-nav-provider-claude').click()
  await h.page.getByTestId('provider-path-claude').fill(script)
  await h.page.getByTestId('provider-path-claude').press('Enter')
  await expect.poll(() => h.page.evaluate(async () => (await window.apiary.settingsGet()).providers.claude.binary)).toBe(script)
  await h.page.getByTestId('settings-save').click()
  await expect(h.page.getByTestId('settings-dialog')).toHaveCount(0)
}
