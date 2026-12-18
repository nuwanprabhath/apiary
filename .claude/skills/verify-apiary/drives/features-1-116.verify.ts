import { test, expect, type Page } from '@playwright/test'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApiary, importAll, type Harness } from '../../../../tests/e2e/helpers'
import { note, shot } from './lib'

/**
 * What 1.114 to 1.116 added, live: auto continue (the General setting, a chat's own row in its chat
 * settings, the composer pill when only that chat has it on), a resident's suggested replies as chips
 * that fill the message box, the MR desk's Approve button on an "okay to approve" line, and removing
 * a host from Open Remote Session's list.
 */
const R = process.cwd()
const RESIDENT = join(R, 'tests/fixtures/fake-claude-resident.mjs')

async function openSettings(h: Harness): Promise<void> {
  await expect(async () => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
    await expect(h.page.getByTestId('settings-dialog')).toBeVisible({ timeout: 1000 })
  }).toPass()
}

/** A stand-in claude for residents that answers each scripted start with its text, logging what it received. */
function residentClaude(scenarios: Record<string, string>): { bin: string; log: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-verify-1116-')))
  const steps = Object.fromEntries(Object.entries(scenarios).map(([k, text]) => [k, [{ text }]]))
  writeFileSync(join(dir, 'scenarios.json'), JSON.stringify({ path: '', scenarios: steps }))
  const log = join(dir, 'received.jsonl')
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!/bin/sh\nFAKE_RESIDENT_LOG=${JSON.stringify(log)} FAKE_RESIDENT_SCENARIOS=${JSON.stringify(join(dir, 'scenarios.json'))} exec node ${JSON.stringify(RESIDENT)} "$@"\n`)
  chmodSync(bin, 0o755)
  writeFileSync(log, '')
  return { bin, log }
}

async function wake(p: Page, prefix: string): Promise<void> {
  const badge = p.locator(`[data-testid^="resident-badge-${prefix}"]`).first()
  if ((await badge.getAttribute('data-state')) === 'asleep') {
    await badge.click({ button: 'right' })
    await p.getByTestId('resident-menu').getByRole('menuitem', { name: 'Turn on' }).click()
  }
  await badge.click()
}

test('auto continue: the General setting, a chat\'s own choice, and the pill when only that chat has it', async () => {
  const h = await launchApiary({ settings: { transcriptChat: true } })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await openSettings(h)
    await p.getByTestId('settings-search').fill('auto continue')
    await p.getByTestId('settings-search').press('Enter')
    const global = p.getByTestId('setting-auto-continue')
    await expect(global).toBeVisible()
    note('global-default', { checked: await global.isChecked() })
    await shot(p, '1-settings-auto-continue')
    await p.getByTestId('settings-cancel').click()

    await p.getByTestId('sidebar').getByText('CSV export', { exact: false }).first().click()
    await expect(p.getByTestId('composer')).toBeVisible()
    await expect(p.getByTestId('auto-continue-pill')).toHaveCount(0)
    await p.getByTestId('composer-commands').click()
    const row = p.locator('[data-testid="composer-setting-option"][data-setting="autoContinue"]')
    await expect(row).toHaveAttribute('aria-checked', 'false')
    await row.click()
    await expect(row).toHaveAttribute('aria-checked', 'true')
    await expect(p.getByTestId('composer-command-footer')).toContainText('this chat only')
    await p.keyboard.press('Escape')
    const pill = p.getByTestId('auto-continue-pill')
    await expect(pill).toBeVisible()
    await shot(p, '2-chat-pill')

    // The choice is the chat's, saved in the library state on disk.
    const userData = await h.app.evaluate(({ app }) => app.getPath('userData'))
    await expect.poll(() => {
      try { return JSON.stringify(JSON.parse(readFileSync(join(userData, 'library-state.json'), 'utf8'))) } catch { return '' }
    }, { timeout: 10_000 }).toContain('"autoContinue":true')

    await pill.click()
    await expect(p.getByTestId('composer-command-menu')).toBeVisible()
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await shot(p, '3-pill-opens-row')
  } finally {
    await h.close()
  }
})

test('a resident\'s suggested replies are chips that fill the message box; the MR desk gets Approve', async () => {
  const { bin, log } = residentClaude({
    'Which one': 'Two ways on. Reply `go ahead` or `wait for CI`.',
    'Desk status': '!1922 is okay to approve: the pipeline passed and the notes are answered.',
  })
  const h = await launchApiary({ claudeBin: bin })
  const p = h.page
  try {
    await importAll(p)
    await openSettings(h)
    await p.getByTestId('settings-nav-residents').click()
    await p.getByTestId('resident-add-regent').click()
    await p.getByTestId('resident-add-mr-desk').click()
    await p.keyboard.press('Escape')

    await wake(p, 'regent')
    const popup = p.getByTestId('resident-popup')
    const box = popup.getByRole('textbox')
    await box.fill('Which one should I pick?')
    await box.press('Enter')
    const chips = popup.getByTestId('resident-reply-chip')
    await expect(chips).toHaveText(['go ahead', 'wait for CI'], { timeout: 15_000 })
    await chips.nth(1).click()
    await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(box).toHaveValue('wait for CI')
    await chips.nth(0).click()
    await expect(box).toHaveValue('go ahead\nwait for CI')
    await shot(p, '4-reply-chips')
    await chips.nth(1).click()
    await expect(box).toHaveValue('go ahead')
    // Nothing is sent until the person sends.
    expect(readFileSync(log, 'utf8')).not.toContain('go ahead')
    await box.press('Enter')
    await expect.poll(() => readFileSync(log, 'utf8'), { timeout: 10_000 }).toContain('"go ahead"')
    await p.keyboard.press('Escape')

    await wake(p, 'mr-desk')
    const desk = p.getByTestId('resident-popup')
    await desk.getByRole('textbox').fill('Desk status?')
    await desk.getByRole('textbox').press('Enter')
    const approve = desk.getByTestId('resident-reply-button')
    await expect(approve).toHaveCount(1, { timeout: 15_000 })
    await expect(approve).toHaveAttribute('aria-label', 'Reply approve !1922')
    note('approve', { label: await approve.textContent() })
    await shot(p, '5-mr-desk-approve')
    await approve.click()
    await expect(approve).toBeDisabled()
    await expect.poll(() => readFileSync(log, 'utf8'), { timeout: 10_000 }).toContain('"approve !1922"')
  } finally {
    await h.close()
  }
})

test('remote dialog: a host removed from the list stays off it, and is saved as hidden', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-verify-ssh-')))
  const sshConfig = join(dir, 'config')
  writeFileSync(sshConfig, 'Host work-box\n  HostName work-box.invalid\nHost spare-box\n  HostName spare-box.invalid\n')
  const h = await launchApiary({ sshConfig })
  const p = h.page
  const open = async (): Promise<void> => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-remote-dialog') })
  }
  try {
    await importAll(p)
    await open()
    const rows = p.getByTestId('remote-host-row')
    await expect(rows).toHaveCount(2)
    await p.getByTestId('remote-host-forget-spare-box').click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('work-box')
    await shot(p, '6-remote-forgot')
    await p.getByTestId('remote-cancel').click()
    await open()
    await expect(rows).toHaveCount(1)
    const userData = await h.app.evaluate(({ app }) => app.getPath('userData'))
    const saved = JSON.parse(readFileSync(join(userData, 'remote-hosts.json'), 'utf8')) as unknown
    note('remote-hosts', saved)
    expect(JSON.stringify(saved)).toContain('spare-box')
  } finally {
    await h.close()
  }
})
