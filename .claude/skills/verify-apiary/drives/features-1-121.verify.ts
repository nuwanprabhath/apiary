import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApiary, importAll, sidebarSession, type Harness } from '../../../../tests/e2e/helpers'
import { note, shot } from './lib'

/**
 * What 1.117 to 1.121 added, live: a session another program has open (a stand-in process and the
 * session file Claude Code would write), the update banner and Settings → Updates, Diagnostics,
 * Regent's status commands, the sidebar row's split button and the notice of a slow remote connect.
 */
const CHAT = join(fileURLToPath(new URL('.', import.meta.url)), '../../../../tests/fixtures/fake-claude-chat.mjs')
const CSV = '11111111-1111-1111-1111-111111111111'

async function openSettings(h: Harness): Promise<void> {
  await expect(async () => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
    await expect(h.page.getByTestId('settings-dialog')).toBeVisible({ timeout: 1000 })
  }).toPass()
}

async function userData(h: Harness): Promise<string> {
  return h.app.evaluate(({ app }) => app.getPath('userData'))
}

test('a session open in another program: sending and resuming ask first', async () => {
  const h = await launchApiary({ claudeBin: CHAT, settings: { transcriptChat: true } })
  const p = h.page
  // A process of the drive's own, named claude, so `ps` and the session file agree.
  const fake = join(realpathSync(mkdtempSync(join(tmpdir(), 'apiary-verify-elsewhere-'))), 'claude')
  const other = spawn('/bin/bash', ['-c', `exec -a ${fake} sleep 120`], { stdio: 'ignore' })
  try {
    mkdirSync(join(h.home, 'sessions'), { recursive: true })
    writeFileSync(join(h.home, 'sessions', `${String(other.pid)}.json`),
      JSON.stringify({ pid: other.pid, sessionId: CSV, entrypoint: 'cli', status: 'idle', startedAt: Date.now() }))
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    await p.getByTestId('composer-input').fill('hello from here')
    await p.getByTestId('composer-input').press('Enter')
    const dialog = p.getByTestId('conflict-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(`pid ${String(other.pid)}`)
    note('conflict', await dialog.textContent())
    await shot(p, '1-conflict-on-send')
    await p.getByTestId('conflict-cancel').click()
    await expect(p.getByTestId('composer-input')).toHaveValue('hello from here')
    await expect(p.getByText('You said:')).toHaveCount(0)
    note('after-cancel', { text: await p.getByTestId('composer-input').inputValue(), notices: await p.getByTestId('notification-message').allTextContents() })
    await shot(p, '2-draft-kept')

    await p.getByTestId('resume-button').click()
    await expect(dialog).toBeVisible()
    await p.getByTestId('conflict-open').click()
    await expect(p.getByTestId('terminal-session')).toBeVisible()
    await shot(p, '3-opened-anyway')
  } finally {
    other.kill('SIGKILL')
    await h.close()
  }
})

test('the update banner and Settings → Updates', async () => {
  const h = await launchApiary({ fakeUpdate: '9.9.9' })
  const p = h.page
  try {
    // The first scheduled check comes later; "Check now" asks at once.
    await openSettings(h)
    await p.getByTestId('settings-nav-updates').click()
    await p.getByTestId('update-check-now').click()
    await expect(p.getByTestId('update-check-result')).toContainText('9.9.9')
    await p.getByTestId('settings-cancel').click()
    const banner = p.getByTestId('update-banner')
    await expect(banner).toBeVisible()
    note('banner', await banner.textContent())
    await shot(p, '4-banner')
    await p.getByTestId('update-settings').click()
    await expect(p.getByTestId('update-version-row')).toBeVisible()
    const carry = p.getByTestId('setting-update-resume-interrupted')
    const crash = p.getByTestId('setting-update-resume-after-crash')
    note('switches', { carry: await carry.isChecked(), crash: await crash.isChecked() })
    await expect(carry).toBeChecked()
    await expect(crash).not.toBeChecked()
    await crash.check()
    await shot(p, '5-updates-section')
    await p.getByTestId('settings-save').click()
    const dir = await userData(h)
    await expect.poll(() => readFileSync(join(dir, 'settings.json'), 'utf8')).toMatch(/"updateResumeAfterCrash":\s*true/)
    await openSettings(h)
    await p.getByTestId('settings-search').fill('scheduled jobs')
    await expect(p.getByTestId('settings-results')).toContainText('Carry on interrupted sessions after an update')
    await shot(p, '6-search')
  } finally { await h.close() }
})

test('diagnostics, status commands and the sidebar split button', async () => {
  const h = await launchApiary()
  const p = h.page
  try {
    // Saving a heap snapshot reveals the file: recorded here, so no file manager opens on the screen.
    await h.app.evaluate(({ shell }) => {
      const g = globalThis as { revealed?: string[] }
      g.revealed = []
      shell.showItemInFolder = (path: string) => { g.revealed?.push(path) }
      shell.openPath = async (path: string) => { g.revealed?.push(path); return '' }
    })
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await openSettings(h)
    await p.getByTestId('settings-nav-diagnostics').click()
    await p.getByTestId('setting-diagnostics-enabled').check()
    await p.getByTestId('settings-save').click()
    const dir = await userData(h)
    await openSettings(h)
    await p.getByTestId('settings-nav-diagnostics').click()
    await expect(p.getByTestId('log-folder-path')).not.toHaveText('Not written yet')
    await expect(p.getByTestId('log-folder-size')).toContainText('file')
    await expect(p.getByTestId('diagnostics-strict-hint')).toBeVisible()
    await p.getByTestId('heap-snapshot-save').click()
    const saved = p.getByTestId('heap-snapshot-saved')
    await expect(saved).toBeVisible({ timeout: 90_000 })
    const revealed = await h.app.evaluate(() => (globalThis as { revealed?: string[] }).revealed)
    expect(revealed).toHaveLength(1)
    expect(revealed?.[0]).toContain(join(dir, 'heap-snapshots'))
    note('revealed', revealed)
    const logDir = (await p.getByTestId('log-folder-path').textContent()) ?? ''
    note('diagnostics', { logDir, size: await p.getByTestId('log-folder-size').textContent(), saved: await saved.textContent() })
    await shot(p, '7-diagnostics')
    expect(existsSync(join(dir, 'logs')) && readdirSync(join(dir, 'logs')).length > 0).toBe(true)

    await p.getByTestId('settings-nav-residents').click()
    const card = p.getByTestId('proactive-status-card')
    await card.scrollIntoViewIfNeeded()
    await p.getByTestId('proactive-status-name').fill('disk')
    await p.getByTestId('proactive-status-command').fill('df -h | head')
    await p.getByTestId('proactive-status-add').click()
    await expect(p.getByTestId('proactive-status-error')).toBeVisible()
    note('pipe-error', await p.getByTestId('proactive-status-error').textContent())
    await p.getByTestId('proactive-status-command').fill('df -h /')
    await p.getByTestId('proactive-status-add').click()
    await expect(p.getByTestId('proactive-status-item-disk')).toBeVisible()
    await expect.poll(() => readFileSync(join(dir, 'settings.json'), 'utf8')).toContain('df -h /')
    await shot(p, '8-status-commands')
    await p.getByTestId('proactive-status-remove-disk').click()
    await expect(p.getByTestId('proactive-status-item-disk')).toHaveCount(0)
    await p.getByTestId('settings-cancel').click()

    const row = sidebarSession(p, 'Fix CSV export bug')
    await row.hover()
    await p.getByTestId('split-session-button').filter({ visible: true }).first().hover()
    await expect(p.getByTestId('layout-picker')).toBeVisible()
    await shot(p, '9-split-picker')
  } finally { await h.close() }
})

test('a slow remote connect says it is still connecting', async () => {
  // ProxyCommand sleep: the connect hangs with no packet sent anywhere.
  const sshConfig = join(realpathSync(mkdtempSync(join(tmpdir(), 'apiary-verify-ssh-'))), 'config')
  writeFileSync(sshConfig, 'Host work-box\n  ProxyCommand sleep 25\n')
  const h = await launchApiary({ sshConfig })
  const p = h.page
  try {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-remote-dialog') })
    await p.getByTestId('remote-host-row').filter({ hasText: 'work-box' }).dblclick()
    const notice = p.getByTestId('notification-message').filter({ hasText: 'Connecting to work-box' })
    await expect(notice).toBeVisible({ timeout: 15_000 })
    note('connecting', await notice.textContent())
    await shot(p, '10-connecting')
    await expect(notice).toHaveCount(0, { timeout: 60_000 })
    await expect(p.getByTestId('remote-error')).toBeVisible()
    note('connect-error', await p.getByTestId('remote-error').textContent())
    await shot(p, '11-connect-failed')
  } finally { await h.close() }
})
