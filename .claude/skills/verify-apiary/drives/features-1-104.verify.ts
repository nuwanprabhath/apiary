import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { launchApiary, importAll, sidebarSession, type Harness } from '../../../../tests/e2e/helpers'
import { note, shot } from './lib'

/**
 * What changed between the 1.91 and 1.104 audits, live: Scout and its menu, erasing a resident's
 * data asking first, reordering the residents, a resident's message box recalling what was sent,
 * the renamed purge item; Rename… in the tab menu, a compaction summary folded, an answered question
 * kept with tool calls hidden, Claude's suggested next message; a question asked in the terminal
 * shown in the chat; the issue/MR and pipeline hover cards, links in a session with no repository;
 * Open existing worktree….
 */
const R = process.cwd()
const RESIDENT = join(R, 'tests/fixtures/fake-claude-resident.mjs')
const CHAT = join(R, 'tests/fixtures/fake-claude-chat.mjs')
const scratch = (name: string): string => realpathSync(mkdtempSync(join(tmpdir(), `apiary-verify-${name}-`)))
function script(dir: string, name: string, body: string): string {
  const bin = join(dir, name)
  writeFileSync(bin, body)
  chmodSync(bin, 0o755)
  return bin
}
async function openSettings(h: Harness, section: string): Promise<void> {
  await expect(async () => {
    await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
    await expect(h.page.getByTestId('settings-dialog')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await h.page.getByTestId(`settings-nav-${section}`).click()
}
const badgeOrder = (p: Page): Promise<Array<string | null>> =>
  p.locator('[data-testid^="resident-badge-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
const barHeight = async (p: Page): Promise<number | undefined> => (await p.getByTestId('status-bar').boundingBox())?.height

test('residents: Scout, erase asks first, reorder, the message box recalls what was sent; privacy purge', async () => {
  const w = script(scratch('resident'), 'claude', `#!/bin/sh\nexec node ${JSON.stringify(RESIDENT)} "$@"\n`)
  const h = await launchApiary({ claudeBin: w })
  const p = h.page
  try {
    await importAll(p)
    await openSettings(h, 'residents')
    await p.getByTestId('resident-add-regent').click()
    await p.getByTestId('resident-add-scout').click()
    await expect(p.getByTestId('resident-card-scout')).toBeVisible()
    await p.getByTestId('resident-action-scout-erase-data').click()
    await expect(p.getByTestId('resident-confirm-dialog')).toBeVisible()
    note('erase-confirm', await p.getByTestId('resident-confirm-dialog').textContent())
    await shot(p, '1-scout-erase-confirm')
    await p.getByTestId('resident-confirm-cancel').click()
    await expect(p.getByTestId('resident-confirm-dialog')).toHaveCount(0)

    // Privacy: the purge item names what the residents keep.
    await p.getByTestId('settings-nav-privacy').click()
    await expect(p.getByTestId('privacy-strict')).toBeChecked()
    await p.getByTestId('privacy-strict').click()
    await expect(p.getByTestId('privacy-consent-dialog')).toBeVisible()
    await p.getByTestId('privacy-consent-cancel').click()
    await expect(p.getByTestId('privacy-strict')).toBeChecked()
    await p.getByTestId('privacy-purge').click()
    const residentsItem = p.getByTestId('privacy-purge-residentHistory')
    await expect(residentsItem).toBeChecked()
    await expect(p.getByTestId('privacy-purge-sessionMetadata')).not.toBeChecked()
    note('purge-items', await p.getByTestId('privacy-purge-dialog').locator('label').allTextContents())
    await expect(p.getByTestId('privacy-purge-dialog')).toContainText("Resident chats, notes and what they keep (MR desk drafts, Scout's tickets, with your notes and backlog)")
    await shot(p, '2-privacy-purge')
    await p.getByTestId('privacy-purge-cancel').click()
    await p.keyboard.press('Escape')
    await expect(p.getByTestId('settings-dialog')).toHaveCount(0)

    const scout = p.getByTestId('resident-badge-scout')
    await expect(scout).toHaveAttribute('data-state', 'asleep')
    await expect(scout.locator('.resident-orb')).toHaveAttribute('data-glyph', 'compass')
    await scout.hover()
    await expect(p.getByTestId('resident-hover-setup')).toContainText('GitLab project')
    await shot(p, '3-scout-hover')
    await p.mouse.move(5, 5)
    await scout.click({ button: 'right' })
    const menu = p.getByTestId('resident-menu')
    const items = await menu.getByRole('menuitem').allTextContents()
    note('scout-menu', items)
    for (const name of ["What's for me", 'Top picks', 'Mark updates read', 'Scout now', 'Reorder residents']) expect(items).toContain(name)
    expect(items).not.toContain('Erase stored data')
    await expect(menu.getByTestId('context-menu-action-check-now')).toBeVisible()
    await p.keyboard.press('Escape')

    // Reorder from the bar's own menu; one arrow key moves Scout before Regent.
    const heights = [await barHeight(p)]
    expect(await badgeOrder(p)).toEqual(['resident-badge-regent', 'resident-badge-scout'])
    await p.getByTestId('status-bar-floor').click({ button: 'right' })
    await p.getByTestId('context-menu-reorder-residents').click()
    await expect(p.getByTestId('resident-reorder')).toBeVisible()
    await expect(scout).toHaveAttribute('data-reordering', 'true')
    await scout.focus()
    await p.keyboard.press('ArrowLeft')
    await expect.poll(() => badgeOrder(p)).toEqual(['resident-badge-scout', 'resident-badge-regent'])
    await shot(p, '4-reorder')
    await p.getByTestId('resident-reorder-done').click()
    await expect(p.getByTestId('resident-reorder')).toHaveCount(0)
    const settingsFile = join(h.home, 'userdata', 'settings.json')
    await expect.poll(() => (JSON.parse(readFileSync(settingsFile, 'utf8')) as { residents: Array<{ id: string }> }).residents.map((r) => r.id)).toEqual(['scout', 'regent'])

    // The Regent's box: Up and Down go through what was sent, and past the newest the draft returns.
    const regent = p.getByTestId('resident-badge-regent')
    if ((await regent.getAttribute('data-state')) === 'asleep') {
      await regent.click({ button: 'right' })
      await p.getByTestId('resident-menu').getByRole('menuitem', { name: 'Turn on' }).click()
    }
    await regent.click()
    const popup = p.getByTestId('resident-popup')
    const box = popup.getByRole('textbox')
    for (const text of ['CSV export', 'worktree switcher']) {
      await box.fill(text)
      await box.press('Enter')
      heights.push(await barHeight(p))
      await expect(popup.getByTestId('resident-session-chip').last()).toBeVisible({ timeout: 15_000 })
    }
    await expect(popup.getByTestId('resident-session-chip').last()).toContainText('Add worktree switcher')
    heights.push(await barHeight(p))
    // Past the newest, the draft comes back.
    await box.fill('draft')
    const recalled: string[] = []
    for (const key of ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown']) {
      await box.press(key)
      recalled.push(await box.inputValue())
    }
    note('history', { recalled, heights })
    expect(recalled).toEqual(['worktree switcher', 'CSV export', 'worktree switcher', 'draft'])
    expect(new Set(heights).size).toBe(1)
    await shot(p, '5-regent-history')
  } finally { await h.close() }
})

/** fake-claude-chat, with a suggested next message after every turn, as claude 2.1.334 sends one. */
function suggestingChat(dir: string): string {
  const js = script(dir, 'suggest.mjs', `
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const id = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : ''
const child = spawn(process.execPath, [${JSON.stringify(CHAT)}, ...args], { stdio: ['inherit', 'pipe', 'inherit'] })
createInterface({ input: child.stdout }).on('line', (line) => {
  process.stdout.write(line + '\\n')
  if (line.includes('"type":"result"')) process.stdout.write(JSON.stringify({ type: 'prompt_suggestion', suggestion: 'run the tests', uuid: 'u', session_id: id }) + '\\n')
})
child.on('exit', (code) => process.exit(code ?? 0))
`)
  return script(dir, 'claude', `#!/bin/sh\nexec node ${JSON.stringify(js)} "$@"\n`)
}

const COMPACT_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const QUESTION = 'Which colour should the button be?'
function compactedSession(): string[] {
  const base = { sessionId: COMPACT_ID, gitBranch: 'main', isSidechain: false, version: '2.1.337' }
  return [
    JSON.stringify({ ...base, type: 'user', uuid: 'c1', timestamp: '2026-09-01T10:00:10.000Z', isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.\n\nSummary:\n1. The export was rewritten.' } }),
    JSON.stringify({ ...base, type: 'assistant', uuid: 'q1', timestamp: '2026-09-01T10:00:20.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_ask', name: 'AskUserQuestion', input: { questions: [{ question: QUESTION, header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: 'Bold.' }, { label: 'Blue', description: 'Calm.' }] }] } }] } }),
    JSON.stringify({ ...base, type: 'user', uuid: 'q2', timestamp: '2026-09-01T10:00:30.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_ask', content: `Your questions have been answered: "${QUESTION}"="Red". You can now continue.` }] } }),
  ]
}

test('chat: Rename… in the tab menu, a compaction summary, an answered question with tool calls hidden, a suggestion', async () => {
  const h = await launchApiary({
    claudeBin: suggestingChat(scratch('suggest')),
    settings: { transcriptChat: true },
    extraSessions: [{ slug: '-compacted', sessionId: COMPACT_ID, title: 'Compacted export session', firstPrompt: 'Rewrite the export', extraLines: compactedSession() }],
  })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Compacted export session').click()
    const summary = p.getByTestId('compact-summary')
    await expect(summary).toHaveAttribute('data-open', 'false')
    await expect(summary).toContainText('Summary of the earlier conversation')
    await p.getByTestId('compact-summary-toggle').click()
    await expect(summary).toHaveAttribute('data-open', 'true')
    await expect(summary).toContainText('The export was rewritten')
    await expect(p.getByTestId('chat-asked')).toHaveAttribute('data-status', 'answered')
    await expect(p.getByTestId('chat-asked-answer')).toHaveText('→ Red')
    await shot(p, '6-compact-and-answer')
    await openSettings(h, 'providers')
    await p.getByTestId('setting-hide-tool-call-io').click()
    await p.getByTestId('settings-save').click()
    await expect(p.getByTestId('settings-dialog')).toHaveCount(0)
    await expect(p.getByTestId('chat-asked-answer')).toHaveText('→ Red')
    note('compacted', { rows: await p.getByTestId('session-item').allTextContents(), tools: await p.getByTestId('chat-tool').count() })
    await expect(p.getByTestId('sidebar')).not.toContainText('being continued')
    await shot(p, '7-answer-with-tools-hidden')

    await sidebarSession(p, 'Fix CSV export bug').click()
    await p.getByTestId('session-tab').filter({ hasText: 'Fix CSV' }).first().click({ button: 'right' })
    await p.getByTestId('tab-menu').getByTestId('context-menu-rename').click()
    const input = p.getByTestId('session-title-input')
    await expect(input).toBeFocused()
    await input.fill('Renamed from the tab menu')
    await input.press('Enter')
    await expect(p.getByTestId('session-title')).toContainText('Renamed from the tab menu')
    await expect(p.getByTestId('sidebar')).toContainText('Renamed from the tab menu')
    await shot(p, '8-renamed')

    const composer = p.getByTestId('composer-input')
    await composer.fill('hello')
    await composer.press('Enter')
    await expect(p.getByTestId('chat-text').last()).toContainText('You said: hello')
    await expect(composer).toHaveAttribute('data-suggestion', 'run the tests')
    note('suggestion', { placeholder: await composer.getAttribute('placeholder') })
    await expect(composer).toHaveAttribute('placeholder', /run the tests.*\(Tab to use\)/)
    await shot(p, '9-suggestion')
    await composer.press('Tab')
    await expect(composer).toHaveValue('run the tests')
    await expect(composer).not.toHaveAttribute('data-suggestion', /./)
  } finally { await h.close() }
})

test('a question Claude asks in its terminal shows over the chat\'s message box', async () => {
  const dir = scratch('question')
  const bin = script(dir, 'claude-question.sh', [
    '#!/bin/sh',
    "printf '\\033[?1049h'",
    "printf '────────────────────────────────────────\\r\\n'",
    "printf '←  ☐ Colour  ☐ Placement  ✔ Submit  →\\r\\n\\r\\n'",
    `printf '${QUESTION}\\r\\n\\r\\n'`,
    "printf '❯ 1. Red\\r\\n     A bold colour.\\r\\n  2. Blue\\r\\n     A calm colour.\\r\\n  3. Type something.\\r\\n'",
    "printf '────────────────────────────────────────\\r\\n  4. Chat about this\\r\\n\\r\\n'",
    "printf 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'",
    'exec sleep 600',
  ].join('\n'))
  const h = await launchApiary({ claudeBin: bin, settings: { transcriptChat: true } })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    await p.getByTestId('resume-button').click()
    // The resume shows the terminal when main answers, so wait for it before switching back.
    await expect(p.getByTestId('view-terminal')).toBeVisible()
    await p.getByTestId('view-transcript').click()
    const card = p.getByTestId('chat-terminal-question')
    await expect(card).toBeVisible({ timeout: 15_000 })
    note('terminal-question', await card.textContent())
    await expect(card).toContainText(QUESTION)
    await expect(card).toContainText('1. Red')
    await expect(card).toContainText('2. Blue')
    await expect(card).not.toContainText('Type something')
    await expect(p.getByTestId('chat-terminal-question-tabs')).toBeVisible()
    await shot(p, '10-terminal-question')
    await p.getByTestId('chat-terminal-question-open').click()
    await expect(p.getByTestId('transcript')).toBeHidden()
  } finally { await h.close() }
})

/** A glab that answers `glab api` for merge requests, issues and pipelines with REST JSON. */
function restGlab(dir: string): string {
  const mr = JSON.stringify({ title: 'Fix the export', state: 'merged', author: { username: 'nuwan' }, labels: ['bug'], source_branch: 'fix/export', target_branch: 'main', description: 'Rewrites the CSV export.' })
  const pipeline = JSON.stringify({ status: 'failed', ref: 'refs/merge-requests/1880/head', sha: 'abc1234', duration: 600, user: { username: 'nuwan' }, source: 'merge_request_event' })
  const jobs = JSON.stringify([{ name: 'lint', status: 'success', stage: 'test', allow_failure: false }, { name: 'e2e', status: 'failed', stage: 'test', allow_failure: false }])
  return script(dir, 'glab', [
    '#!/bin/sh',
    'for a in "$@"; do last="$a"; done',
    'case "$last" in',
    `  *pipelines/*/jobs*) echo '${jobs}' ;;`,
    `  *pipelines/*) echo '${pipeline}' ;;`,
    `  *) echo '${mr}' ;;`,
    'esac',
  ].join('\n'))
}

const SCRATCH_ID = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
const PROSE = 'I opened https://gitlab.com/grp/proj/-/merge_requests/1880 for it. MR pipeline 3172405588 failed on e2e, and !1881 waits on it.'

test('reference cards on a title MR and a pipeline number, links in a folder with no repository, Open existing worktree', async () => {
  const h = await launchApiary({
    gitlabRemote: true,
    glabPath: restGlab(scratch('glab')),
    sessionTitle: '!1776 Fix the export',
    extraSessions: [{
      slug: '-scratch', sessionId: SCRATCH_ID, title: 'Scratch pipeline check', firstPrompt: 'check the pipeline',
      extraLines: [JSON.stringify({ sessionId: SCRATCH_ID, gitBranch: 'main', isSidechain: false, version: '2.1.337', type: 'assistant', uuid: 'p1', timestamp: '2026-09-01T10:00:20.000Z', message: { role: 'assistant', content: [{ type: 'text', text: PROSE }] } })],
    }],
  })
  const p = h.page
  try {
    await h.app.evaluate(({ shell }) => { shell.openExternal = async () => {} })
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix the export', { exact: false }).click()
    const title = p.getByTestId('session-title-link').first()
    await expect(title).toBeVisible()
    const box = await title.boundingBox()
    await p.mouse.move((box?.x ?? 0) + 5, (box?.y ?? 0) + 5)
    const card = p.getByTestId('reference-card')
    await expect(card).toBeVisible()
    await expect(card.getByTestId('reference-card-title')).toContainText('Fix the export')
    await expect(card.getByTestId('reference-card-state')).toHaveAttribute('data-state', 'merged')
    note('mr-card', await card.textContent())
    await shot(p, '11-mr-card')
    await p.mouse.move(5, 5)
    await expect(card).toHaveCount(0)

    // A scratch folder, no repository: the session's own MR URL gives the project.
    await sidebarSession(p, 'Scratch pipeline check').click()
    await expect(p.getByText('waits on it')).toBeVisible()
    await shot(p, '12a-scratch-session')
    const links = p.locator('a.ref-link')
    const hrefs = await links.evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href')]))
    note('scratch-links', hrefs)
    expect(hrefs).toContainEqual(['3172405588', 'https://gitlab.com/grp/proj/-/pipelines/3172405588'])
    expect(hrefs).toContainEqual(['!1881', 'https://gitlab.com/grp/proj/-/merge_requests/1881'])
    const pipe = links.filter({ hasText: '3172405588' }).first()
    const pbox = await pipe.boundingBox()
    await p.mouse.move((pbox?.x ?? 0) + 5, (pbox?.y ?? 0) + 5)
    await expect(card).toBeVisible()
    await expect(card.getByTestId('reference-card-state')).toContainText(/failed/i)
    await expect(card.getByTestId('reference-card-failed')).toContainText('e2e')
    await expect(card.getByTestId('reference-card-jobs')).toBeVisible()
    note('pipeline-card', await card.textContent())
    await shot(p, '12-pipeline-card')
    await p.mouse.move(5, 5)

    // A worktree made outside Apiary, opened from the folder's "+" menu.
    const ext = join(dirname(h.repoRoot), 'repo-c-ext')
    execFileSync('git', ['-C', h.repoRoot, 'worktree', 'add', '-q', '-b', 'feature/ext', ext])
    const folder = p.locator('.project-row-wrap:has(> button[data-testid="project-toggle"] .project-label:text-is("repo-c"))')
    await folder.hover()
    await folder.getByTestId('new-session-button').click()
    await p.getByTestId('context-menu-open-worktree').click()
    const rows = p.getByTestId('existing-worktree-row')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('repo-c-ext')
    note('existing-worktrees', await rows.allTextContents())
    await shot(p, '13-open-existing-worktree')
    await rows.click()
    await expect(p.getByTestId('new-worktree-dialog')).toHaveCount(0)
    await expect(p.getByTestId('session-title').last()).toHaveAttribute('data-cwd', /\/repo-c-ext$/)
    await expect(p.getByTestId('sidebar')).toContainText('repo-c-ext')
    await shot(p, '14-worktree-opened')
  } finally { await h.close() }
})
