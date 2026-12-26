import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchApiary, importAll, sidebarSession, relaunchApiary, consenting, type Harness } from '../../../../tests/e2e/helpers'
import { STANDARD_SESSIONS } from '../../../../tests/fixtures/standard'
import { note, shot } from './lib'

/**
 * What changed between the 1.109 and 1.113 audits, live: Scout's Tickets tab and its folding
 * sections (kept over a restart, opened by a search); Refresh playbooks' busy state and its
 * notification; the holiday range; General's close-window and login toggles; the sign-in token;
 * the purge dialog's Scout label; Slack's typed field sent by Save; Matrix theme; the window-close
 * confirm; the terminal menu; a work-item link's hover card.
 */
const REPO = resolve(import.meta.dirname, '../../../..')
const TKA = join(REPO, 'resources/residents/tka')
/** Four judged tickets in a Scout tka.db (Top picks, Data-loss bugs, Needs clarification); built with tka's own test helpers. */
const SEED = `import sys
from pathlib import Path
from tka.signals import facts as build_facts
from tka.store import Store
from tests.helpers import CFG, ME, issue
from tests.test_report import NOW, j

state = Path(sys.argv[1]); state.mkdir(parents=True, exist_ok=True)
s = Store(state / 'tka.db')
s.meta_set('baseline_done', True)
def add(iid, judgment, **kw):
    i = issue(iid, **kw)
    f = build_facts(i, [], [], [], CFG, ME, NOW, 'unassigned')
    s.upsert_ticket(dict(i, _notes=[]), f)
    s.put_judgment(iid, f['content_hash'], 1, judgment)
add(101, j(), weight=90, title='Ticket one-oh-one export')
add(102, j(), weight=50, title='Ticket one-oh-two')
add(201, j(type='fix', data_loss_risk='likely', data_loss_evidence='drops rows'), title='Data loss ticket')
add(301, j(readiness='needs-clarification', open_questions=['which?']), title='Unclear ticket')
s.close()
`
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59' }

const scratch = (name: string): string => mkdtempSync(join(tmpdir(), `apiary-verify-${name}-`))
const userData = (h: Harness): Promise<string> => h.app.evaluate(({ app }) => app.getPath('userData'))
const settingsJson = async (h: Harness): Promise<Record<string, unknown>> => JSON.parse(readFileSync(join(await userData(h), 'settings.json'), 'utf8')) as Record<string, unknown>

async function openSettings(h: Harness, section: string): Promise<void> {
  await expect(async () => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
    await expect(h.page.getByTestId('settings-dialog')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await h.page.getByTestId(`settings-nav-${section}`).click()
}

test('scout tickets: sections fold, the fold survives a restart, a search shows matches inside a folded section', async () => {
  const clone = scratch('clone')
  const scout = { id: 'scout', kind: 'scout', name: 'Scout', enabled: true, model: 'default', digestModel: 'default', schedule: ALWAYS, pauseAboveUsagePercent: 0, options: { project: 'group/project', repoPath: clone } }
  const h = await launchApiary({ settings: { residents: [scout] } })
  const p = h.page
  try {
    const state = join(await userData(h), 'residents', 'scout', 'tka', 'state')
    mkdirSync(state, { recursive: true })
    execFileSync('python3', ['-c', SEED, state], { env: { ...process.env, PYTHONPATH: TKA } })
    await p.getByTestId('resident-badge-scout').click()
    await p.getByTestId('proactive-tab-tickets').click()
    await expect(p.getByTestId('tickets-tab')).toBeVisible()
    await p.getByTestId('tickets-refresh').click()
    await expect(p.getByTestId('ticket-101')).toBeVisible({ timeout: 20_000 })
    const toggle = p.getByTestId('ticket-section-toggle-picks')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await shot(p, '1-tickets-open')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(p.getByTestId('ticket-101')).toHaveCount(0)
    await expect(p.getByTestId('ticket-201')).toBeVisible()
    const stored = await p.evaluate(() => localStorage.getItem('apiary.ticketSectionCollapsed'))
    await shot(p, '2-picks-folded')

    await relaunchApiary(h)
    await h.page.getByTestId('resident-badge-scout').click()
    await h.page.getByTestId('proactive-tab-tickets').click()
    await expect(h.page.getByTestId('ticket-201')).toBeVisible({ timeout: 20_000 })
    const after = h.page.getByTestId('ticket-section-toggle-picks')
    await expect(after).toHaveAttribute('aria-expanded', 'false')
    await expect(h.page.getByTestId('ticket-101')).toHaveCount(0)
    await shot(h.page, '3-folded-after-restart')

    await h.page.getByTestId('tickets-search').fill('one-oh-one')
    await expect(h.page.getByTestId('ticket-section-picks').getByTestId('ticket-101')).toBeVisible()
    await expect(h.page.getByTestId('ticket-201')).toHaveCount(0)
    const expandedWhileSearching = await after.getAttribute('aria-expanded')
    await shot(h.page, '4-search-into-folded')
    await h.page.getByTestId('tickets-search').press('Escape')
    await expect(h.page.getByTestId('ticket-101')).toHaveCount(0)
    note('tickets', { stored, expandedWhileSearching })
  } finally {
    await h.close()
  }
})

const PB = '11111111-1111-4111-8111-111111111111'
test('playbooks: Refresh shows it is busy, keeps the menu open, then a notification with the count', async () => {
  const pb = { id: PB, name: 'Ship it', when: 'before a merge request', text: 'Run e2e', mode: 'ask', projects: ['ternandsparrow/paratoo-fdcp'], enabled: true, fillIns: {}, updatedAt: '2026-01-01T00:00:00.000Z' }
  const h = await launchApiary({ gitlabRemote: true, userDataFiles: { 'playbooks.json': JSON.stringify({ version: 2, playbooks: [pb], defaultProjects: [], follows: {} }) } })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Repo root session').click()
    await p.getByTestId('playbooks-chip').click()
    const item = p.getByTestId('playbooks-refresh')
    await expect(item).toBeVisible()
    // Record every state the item passes through, however brief.
    await item.evaluate((el) => {
      const w = window as unknown as { seen: string[] }
      w.seen = []
      const rec = (): void => { w.seen.push(`busy=${el.getAttribute('aria-busy')} disabled=${String((el as HTMLButtonElement).disabled)} spinner=${String(el.querySelector('.spinner') !== null)}`) }
      new MutationObserver(rec).observe(el, { attributes: true, subtree: true })
    })
    await item.click()
    const msg = p.getByTestId('notification-message').filter({ hasText: 'Playbooks refreshed' })
    await expect(msg).toHaveText('Playbooks refreshed: 1 available')
    const kind = await p.getByTestId('notification').filter({ hasText: 'Playbooks refreshed' }).getAttribute('data-kind')
    await expect(p.getByTestId('playbooks-menu')).toBeVisible()
    await expect(item).toBeEnabled()
    const seen = await p.evaluate(() => (window as unknown as { seen: string[] }).seen)
    await shot(p, '5-playbooks-refreshed')
    note('playbooks-refresh', { seen, kind, ariaBusyAfter: await item.getAttribute('aria-busy') })
    expect(seen.some((s) => s.startsWith('busy=true disabled=true spinner=true'))).toBe(true)
  } finally {
    await h.close()
  }
})

test('settings: holiday range, General toggles, sign-in token, purge label, Slack Save, Matrix theme', async () => {
  const h = await launchApiary({ electronArgs: ['--use-mock-keychain', '--password-store=basic'], settings: { ...consenting('slackBridge') } })
  const p = h.page
  try {
    await openSettings(h, 'residents')
    await expect(p.getByTestId('proactive-hours')).toBeVisible()
    await p.getByTestId('proactive-holiday').scrollIntoViewIfNeeded()
    await p.getByTestId('proactive-away-from').fill('2027-01-10')
    await p.getByTestId('proactive-away-to').fill('2027-01-05')
    await expect(p.getByTestId('proactive-away-error')).toHaveText('The end date is before the start date.')
    const awayWhileError = ((await settingsJson(h)).proactive as { away?: unknown } | undefined)?.away ?? null
    await shot(p, '6-holiday-error')
    await p.getByTestId('proactive-away-to').fill('2027-01-20')
    await expect(p.getByTestId('proactive-away-error')).toHaveCount(0)
    await expect(p.getByTestId('proactive-away-summary')).toContainText('Away')
    await expect.poll(async () => ((await settingsJson(h)).proactive as { away?: unknown }).away).toEqual({ from: '2027-01-10', to: '2027-01-20' })
    const summary = await p.getByTestId('proactive-away-summary').textContent()
    await shot(p, '7-holiday-saved')
    await p.getByTestId('proactive-away-clear').click()
    await expect(p.getByTestId('proactive-away-from')).toHaveValue('')
    await expect.poll(async () => ((await settingsJson(h)).proactive as { away?: unknown }).away).toBeNull()
    note('holiday', { awayWhileError, summary })

    await p.getByTestId('settings-nav-general').click()
    const confirm = p.getByTestId('setting-confirm-close-window')
    await expect(confirm).toBeChecked()
    await confirm.uncheck()
    await expect.poll(async () => (await settingsJson(h)).confirmCloseWindowWithTabs).toBe(false)
    await confirm.check()
    const login = p.getByTestId('setting-open-at-login')
    note('general', { openAtLoginDisabled: await login.isDisabled(), loginRow: await login.locator('xpath=ancestor::label[1]').textContent().catch(() => null) })
    await shot(p, '8-general')

    await p.getByTestId('settings-nav-provider-claude').click()
    const mainRow = p.getByTestId('account-main')
    const mainText = await mainRow.textContent()
    await p.getByTestId('account-token-main').click()
    await expect(p.getByTestId('account-token-editor-main')).toBeVisible()
    await p.getByTestId('account-token-input-main').fill('bad')
    await p.getByTestId('account-token-save-main').click()
    await expect(p.getByTestId('account-token-error-main')).toBeVisible()
    const badError = await p.getByTestId('account-token-error-main').textContent()
    const token = `sk-ant-oat01-${'A'.repeat(30)}`
    await p.getByTestId('account-token-input-main').fill(token)
    await p.getByTestId('account-token-save-main').click()
    await expect(p.getByTestId('account-sign-in-main')).toContainText('Signs in with a token until')
    const accounts = readFileSync(join(await userData(h), 'accounts.json'), 'utf8')
    await shot(p, '9-sign-in-token')
    note('accounts', { mainText, badError, signIn: await p.getByTestId('account-sign-in-main').textContent(), sealedPresent: accounts.includes('"sealed"'), plainTokenOnDisk: accounts.includes(token) })
    expect(accounts.includes(token)).toBe(false)

    await p.getByTestId('settings-nav-privacy').click()
    await p.getByTestId('privacy-purge').click()
    const resLabel = await p.getByTestId('privacy-purge-dialog').textContent()
    await shot(p, '10-purge-dialog')
    await p.getByTestId('privacy-purge-cancel').click()
    note('purge', { hasNotesAndBacklog: resLabel?.includes("Scout's tickets, with your notes and backlog") })

    await p.getByTestId('settings-nav-slack').click()
    await p.getByTestId('slack-owner').fill('U0123ABCD')
    const errBefore = await p.getByTestId('slack-owner-error').count()
    await p.getByTestId('settings-save').click()
    await expect(p.getByTestId('settings-dialog')).toHaveCount(0)
    const slackFile = join(await userData(h), 'slack.json')
    const owner = (): unknown => (JSON.parse(readFileSync(slackFile, 'utf8')) as Record<string, unknown>).ownerId
    await expect.poll(owner, { timeout: 10_000 }).toBe('U0123ABCD').catch(() => undefined)
    note('slack', { errBefore, slackJson: JSON.parse(readFileSync(slackFile, 'utf8')) })
    expect(owner()).toBe('U0123ABCD')

    await openSettings(h, 'themes')
    const matrix = p.locator('[data-testid="theme-card"][data-theme-id="builtin:matrix"]')
    await matrix.click()
    await expect(matrix).toHaveAttribute('data-active', 'true')
    await expect.poll(() => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())).toBe('#22ff5aff')
    await shot(p, '11-matrix')
  } finally {
    await h.close()
  }
})

test('window close asks with two tabs; terminal menu items', async () => {
  const h = await launchApiary()
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    await sidebarSession(p, 'Add worktree switcher').click()
    await expect(p.getByTestId('session-tab')).toHaveCount(2)
    await p.getByTestId('shell-toggle').first().click()
    const shell = p.getByTestId('terminal-shell').first()
    await expect(shell).toBeVisible()
    await shell.click({ button: 'right' })
    const menu = p.getByTestId('terminal-menu')
    await expect(menu).toBeVisible()
    const items = await menu.getByRole('menuitem').allTextContents()
    await shot(p, '12-terminal-menu')
    await p.keyboard.press('Escape')
    note('terminal-menu', items)

    // A window reports its tabs half a second after they change, with its layout: before that, main counts too few to ask.
    const layout = join(await userData(h), 'session-layout.json')
    await expect.poll(() => existsSync(layout) && readFileSync(layout, 'utf8').includes(STANDARD_SESSIONS.switcher.id)).toBe(true)
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close() })
    const dialog = p.getByTestId('window-close-dialog')
    await expect(dialog).toBeVisible()
    const heading = await dialog.textContent()
    await shot(p, '13-close-confirm')
    await p.getByTestId('window-close-cancel').click()
    await expect(dialog).toHaveCount(0)
    note('close-confirm', { heading, windowsAfterCancel: h.app.windows().length })
    expect(h.app.windows().length).toBe(1)
  } finally {
    await h.close()
  }
})

const SCRATCH_ID = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
test('a work-item link gets the issue hover card', async () => {
  const dir = scratch('glab')
  const glab = join(dir, 'glab')
  const issue = JSON.stringify({ title: 'Ticket from a work item', state: 'opened', author: { username: 'nuwan' }, labels: ['x'] })
  writeFileSync(glab, ['#!/bin/sh', 'for a in "$@"; do last="$a"; done', 'echo "$last" >> "$(dirname "$0")/calls.log"', `echo '${issue}'`].join('\n'))
  chmodSync(glab, 0o755)
  const prose = 'See [#2744](https://gitlab.com/grp/proj/-/work_items/2744) for the ticket.'
  const h = await launchApiary({
    gitlabRemote: true, glabPath: glab,
    extraSessions: [{
      slug: '-scratch', sessionId: SCRATCH_ID, title: 'Scratch work item', firstPrompt: 'check',
      extraLines: [JSON.stringify({ sessionId: SCRATCH_ID, gitBranch: 'main', isSidechain: false, version: '2.1.337', type: 'assistant', uuid: 'p1', timestamp: '2026-09-01T10:00:20.000Z', message: { role: 'assistant', content: [{ type: 'text', text: prose }] } })],
    }],
  })
  const p = h.page
  try {
    await h.app.evaluate(({ shell }) => { shell.openExternal = async () => {} })
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Scratch work item').click()
    const link = p.locator('a[href*="/-/work_items/2744"]').first()
    await expect(link).toBeVisible()
    const box = await link.boundingBox()
    await p.mouse.move((box?.x ?? 0) + 5, (box?.y ?? 0) + 5)
    const card = p.getByTestId('reference-card')
    await expect(card).toBeVisible()
    await expect(card.getByTestId('reference-card-title')).toContainText('Ticket from a work item')
    const copyButtons = await p.locator('.ref-link-wrap:has(a[href*="work_items"]) [data-testid="ref-copy"]').count()
    await shot(p, '14-work-item-card')
    note('work-item', { card: await card.textContent(), copyButtons, glabCalls: readFileSync(join(dir, 'calls.log'), 'utf8') })
  } finally {
    await h.close()
  }
})
