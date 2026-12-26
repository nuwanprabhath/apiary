import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchApiary, importAll, sidebarSession, type Harness } from '../../../../tests/e2e/helpers'
import { note, shot } from './lib'

/**
 * What changed between the 1.104 and 1.108 audits, live: playbooks (the chip and its menu, the pencil
 * opening Settings on that playbook, Alt+arrow reorder saved to playbooks.json); Settings' Cancel
 * asking before it drops an open edit, and Save committing it; the status bar's Reset size only away
 * from Compact; a click on a terminal's host outside xterm focusing the terminal.
 */
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const PROJECT = 'ternandsparrow/paratoo-fdcp'
const playbook = (id: string, name: string, text: string) => ({
  id, name, when: 'before a merge request', text, mode: 'ask', projects: [PROJECT], enabled: true, fillIns: {},
  updatedAt: '2026-01-01T00:00:00.000Z',
})

async function openSettings(h: Harness, section: string): Promise<void> {
  await expect(async () => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
    await expect(h.page.getByTestId('settings-dialog')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await h.page.getByTestId(`settings-nav-${section}`).click()
}
const userData = (h: Harness): Promise<string> => h.app.evaluate(({ app }) => app.getPath('userData'))

test('playbooks: chip, menu, pencil to Settings, Alt+arrow reorder saved', async () => {
  const h = await launchApiary({
    gitlabRemote: true,
    userDataFiles: { 'playbooks.json': JSON.stringify({ version: 2, playbooks: [playbook(A, 'Ship it', 'Run e2e on {{runner}}'), playbook(B, 'Review', 'Read the diff')], defaultProjects: [], follows: {} }) },
  })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Repo root session').click()
    const chip = p.getByTestId('playbooks-chip')
    await expect(chip).toContainText('Playbooks 2')
    await chip.click()
    await expect(p.getByTestId('playbooks-menu')).toBeVisible()
    const rows = await p.getByTestId('playbooks-menu-row').count()
    const items = { refresh: await p.getByTestId('playbooks-refresh').isVisible(), pause: await p.getByTestId('playbooks-pause').isVisible(), start: await p.getByTestId('playbooks-start').isVisible() }
    await shot(p, '1-playbooks-menu')
    await p.getByTestId(`playbooks-edit-${A}`).click()
    await expect(p.getByTestId('settings-dialog')).toBeVisible()
    await expect(p.getByTestId('playbook-name')).toHaveValue('Ship it')
    await expect(p.getByTestId('playbook-fill-in-runner')).toBeVisible()
    await shot(p, '2-pencil-opens-editor')
    await p.getByTestId('playbook-cancel').click()
    await expect(p.getByTestId(`playbook-card-${B}`)).toBeVisible()
    const order = (): Promise<string[]> => p.locator('[data-testid^="playbook-card-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''))
    const before = await order()
    await p.getByTestId(`playbook-move-${B}`).focus()
    await p.keyboard.press('Alt+ArrowUp')
    await expect.poll(order).toEqual([`playbook-card-${B}`, `playbook-card-${A}`])
    const focused = await p.evaluate(() => document.activeElement?.getAttribute('data-testid'))
    const file = join(await userData(h), 'playbooks.json')
    await expect.poll(() => (JSON.parse(readFileSync(file, 'utf8')) as { playbooks: Array<{ id: string }> }).playbooks.map((x) => x.id)).toEqual([B, A])
    await shot(p, '3-reordered')
    note('playbooks', { chipRows: rows, items, before, after: await order(), focusedAfterMove: focused })
  } finally {
    await h.close()
  }
})

test('settings: Cancel with an open edit asks first; Save commits it', async () => {
  const h = await launchApiary()
  const p = h.page
  try {
    await openSettings(h, 'provider-claude')
    await p.getByTestId('account-add').click()
    await p.getByTestId('account-name').fill('Work')
    await p.getByTestId('settings-nav-search').click()
    await p.getByTestId('settings-nav-provider-claude').click()
    await expect(p.getByTestId('account-name')).toHaveValue('Work')
    await p.getByTestId('settings-cancel').click()
    await expect(p.getByTestId('settings-discard-dialog')).toBeVisible()
    await shot(p, '4-discard-asks')
    await p.getByTestId('settings-discard-keep').click()
    await expect(p.getByTestId('settings-dialog')).toBeVisible()
    await p.getByTestId('settings-save').click()
    await expect(p.getByTestId('settings-dialog')).toHaveCount(0)
    const accounts = readFileSync(join(await userData(h), 'accounts.json'), 'utf8')
    expect(accounts).toContain('Work')
    note('settings-open-edits', { accountsJsonHasWork: accounts.includes('Work') })
  } finally {
    await h.close()
  }
})

test('status bar: Reset size only away from Compact; a click beside the rows focuses the terminal', async () => {
  const inHours = (n: number): string => new Date(Date.now() + n * 3_600_000).toISOString()
  // The bar shows only with something in it; the harness turns the usage plugin off.
  process.env.APIARY_FAKE_USAGE = JSON.stringify({ limits: [{ kind: 'session', percent: 80, resets_at: inHours(2) }, { kind: 'weekly_all', percent: 31, resets_at: inHours(80) }] })
  const h = await launchApiary({ settings: { plugins: { 'claude-usage': true } } })
  delete process.env.APIARY_FAKE_USAGE
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    const menuIds = async (): Promise<string[]> => {
      await p.getByTestId('status-bar-floor').click({ button: 'right' })
      await expect(p.getByTestId('status-bar-menu')).toBeVisible()
      const ids = await p.locator('[data-testid^="context-menu-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''))
      return ids
    }
    const atCompact = await menuIds()
    await p.getByTestId('context-menu-tall').click()
    await expect.poll(async () => (await p.getByTestId('status-bar').boundingBox())?.height).toBe(52)
    const atTall = await menuIds()
    await p.keyboard.press('Escape')

    await sidebarSession(p, 'Fix CSV export bug').click()
    await p.getByTestId('shell-toggle').click()
    const sh = p.getByTestId('terminal-shell')
    await expect(sh.locator('.xterm')).toBeVisible()
    await p.locator('body').click({ position: { x: 2, y: 2 } })
    const host = await sh.boundingBox()
    const rows = await sh.locator('.xterm-screen').boundingBox()
    // The host's top strip above .xterm (xterm fills the width and starts ~11 px down): not on .xterm.
    const y = host!.y + 3
    const geometry = await sh.evaluate((el) => {
      const r = (e: Element | null) => { const b = e?.getBoundingClientRect(); return b === undefined ? null : { x: b.x, y: b.y, w: b.width, h: b.height } }
      const hostEl = el.querySelector('.terminal-host') ?? el
      return { testid: r(el), host: r(hostEl), xterm: r(el.querySelector('.xterm')), hostClass: hostEl.className }
    })
    note('terminal-geometry', geometry)
    const onXterm = await p.evaluate(([x, yy]) => document.elementFromPoint(x, yy)?.closest('.xterm') !== null, [host!.x + 4, y] as const)
    await p.mouse.click(host!.x + 4, y)
    const focused = await p.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea') ?? false)
    await p.keyboard.type('echo HELLO_$((6*7))\n')
    await expect(sh).toContainText('HELLO_42')
    await shot(p, '5-terminal-focus')
    note('status-and-focus', { atCompact, atTall, host, rows, clickPointOnXterm: onXterm, focusedAfterClick: focused })
    expect(atCompact).not.toContain('context-menu-reset')
    expect(atTall).toContain('context-menu-reset')
    expect(onXterm).toBe(false)
    expect(focused).toBe(true)
  } finally {
    await h.close()
  }
})
