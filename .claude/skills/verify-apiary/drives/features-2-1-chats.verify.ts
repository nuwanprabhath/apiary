import { test, expect, type Page } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importAll, relaunchApiary, sidebarSession, type Harness } from '../../../../tests/e2e/helpers'
import { FAKE_CLAUDE, folder, launchWithAgents, openSettings, stage } from './agents'
import { note, shot } from './lib'

/** What a chat keeps when it ends, where a new session opens, who gets the keyboard, and a session open or off elsewhere. */
const say = async (p: Page, text: string): Promise<void> => {
  await p.getByTestId('composer-input').fill(text)
  await p.getByTestId('composer-input').press('Enter')
}
const left = (p: Page) => p.getByTestId('chat-queued')
const terminal = (p: Page) => p.locator('[data-testid="terminal-session"]:visible')
const tempDir = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'apiary-drive-')))

/** A stand-in claude that can be taken away and put back, says its pid, and keeps what it was sent. */
function removableClaude() {
  const dir = tempDir()
  const [bin, pid, log] = [join(dir, 'claude'), join(dir, 'pid'), join(dir, 'heard.jsonl')]
  writeFileSync(bin, `#!/bin/sh\necho $$ > ${pid}\nAPIARY_FAKE_CLAUDE_LOG=${log} exec node ${FAKE_CLAUDE} "$@"\n`)
  chmodSync(bin, 0o755)
  return {
    bin,
    takeAway: () => { renameSync(bin, `${bin}.away`) },
    putBack: () => { renameSync(`${bin}.away`, bin) },
    kill: () => { process.kill(Number(readFileSync(pid, 'utf8')), 'SIGKILL') },
    heard: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { text: string }).text) : []),
    remove: () => { rmSync(dir, { recursive: true, force: true }) },
  }
}

/** Keys typed with no click reach the terminal in front. */
async function keysReachTerminal(p: Page, keys: string): Promise<void> {
  await expect.poll(() => p.evaluate(() => document.activeElement?.closest('[data-testid="terminal-session"]') !== null)).toBe(true)
  await p.keyboard.type(keys)
  await expect(terminal(p)).toContainText(keys)
}

test('Claude: a message left when its chat ends, and Terminal takes the keyboard', async () => {
  const s = stage()
  const c = removableClaude()
  const h = await launchWithAgents(s, [], { claudeBin: c.bin })
  const p = h.page
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Fix CSV export bug').click()
    c.takeAway()
    await say(p, 'first, with no claude')
    await expect(left(p)).toContainText('Not sent. It goes with your next message')
    await expect(p.getByTestId('chat-error')).toContainText('Claude was not found.')
    await expect(p.getByTestId('chat-set-up')).toBeVisible()
    await shot(p, '1-not-sent')
    await sidebarSession(p, 'Add worktree switcher').click()
    await expect(left(p)).toHaveCount(0)
    await sidebarSession(p, 'Fix CSV export bug').click()
    await expect(left(p)).toContainText('Not sent')
    c.putBack()
    await say(p, 'second, with claude back')
    await expect(p.getByTestId('chat-text').last()).toContainText('You said: second, with claude back')
    await expect(left(p)).toHaveCount(0)
    expect(c.heard()).toEqual(['first, with no claude', 'second, with claude back'])

    await say(p, 'slow please')
    await expect(p.getByTestId('chat-streaming')).toContainText('word3')
    await say(p, 'third, while it works')
    await expect.poll(() => c.heard().length).toBe(4)
    c.kill()
    await expect(left(p)).toContainText('May not have been read')
    await shot(p, '2-may-not-have-been-read')
    await say(p, 'fourth, after it ended')
    await expect(p.getByTestId('chat-text').last()).toContainText('You said: fourth, after it ended')
    await expect(left(p)).toContainText('May not have been read')
    expect(c.heard().filter((t) => t.startsWith('third'))).toHaveLength(1)
    await p.getByTestId('chat-queued-send-again').click()
    await expect(p.getByTestId('chat-text').last()).toContainText('You said: third, while it works')
    await expect(left(p)).toHaveCount(0)
    note('claude-heard', c.heard())

    await p.getByTestId('resume-button').click()
    await expect(terminal(p)).toContainText('fake claude is up')
    await keysReachTerminal(p, 'KEYS-ONE')
    await p.getByTestId('view-transcript').click()
    await expect(terminal(p)).toHaveCount(0)
    await p.getByTestId('view-terminal').click()
    await keysReachTerminal(p, 'KEYS-TWO')
    await shot(p, '3-terminal-has-the-keyboard')
  } finally { await h.close(); s.remove(); c.remove() }
})

/** File > New Session in Folder, with the folder picker answered. */
const startFromMenu = (h: Harness, id: string, picked: string) => h.app.evaluate(({ dialog, Menu }, [item, path]) => {
  dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as never
  ;(Menu.getApplicationMenu()?.getMenuItemById(item)?.click as () => void)()
}, [`new-session-in-folder-${id}`, picked] as const)

test('OpenCode: its new sessions open where its page says, and a message left goes with the next', async () => {
  const s = stage()
  const work = tempDir()
  const h = await launchWithAgents(s, ['opencode'])
  const p = h.page
  const tabs = p.getByTestId('session-tab')
  const inChat = async (): Promise<void> => {
    await expect(p.getByTestId('composer-agent')).toContainText('OpenCode')
    await expect(p.getByTestId('view-transcript')).toHaveAttribute('data-active', 'true')
    await expect(p.getByTestId('pending-chat')).toHaveCount(0)
    await expect(terminal(p)).toHaveCount(0)
  }
  const add = async (): Promise<void> => {
    await folder(p, 'work-a').getByTestId('new-session-button').click()
    await p.getByRole('menuitem', { name: 'New OpenCode session here' }).click()
  }
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await add()
    await expect(terminal(p)).toContainText('ctrl+p')
    await openSettings(h, 'provider-opencode')
    await p.getByTestId('provider-newInChat-opencode').selectOption('true')
    await p.getByTestId('settings-save').click()
    await startFromMenu(h, 'opencode', work)
    await expect(tabs).toHaveCount(2)
    await inChat()
    await shot(p, '4-opencode-from-the-menu')
    await add()
    await expect(tabs).toHaveCount(3)
    await inChat()
    await say(p, 'Check the CSV export')
    await expect(p.getByTestId('chat-timeline')).toContainText('Heard: Check the CSV export')

    s.openCode.script([[{ say: 'Working ' }, { hold: 'never' }]])
    await say(p, 'hold on')
    await expect(p.getByTestId('chat-timeline')).toContainText('Working')
    await say(p, 'sent while it works')
    await expect(left(p)).toContainText('Queued')
    const chats = s.openCode.received().flatMap((r) => (r.kind === 'start' && r.surface === 'chat' ? [r.pid] : []))
    process.kill(chats.at(-1) ?? 0, 'SIGKILL')
    // OpenCode is given one message at a time, so this one never left Apiary.
    await expect(left(p)).toContainText('Not sent. It goes with your next message')
    await shot(p, '5-opencode-not-sent')
    await say(p, 'after the end')
    await expect(p.getByTestId('chat-timeline')).toContainText('Heard: after the end')
    await expect(p.getByTestId('chat-timeline')).toContainText('Heard: sent while it works')
    await expect(left(p)).toHaveCount(0)
    await p.getByTestId('resume-button').click()
    await expect(terminal(p)).toContainText('ctrl+p')
    await keysReachTerminal(p, 'typed-with-no-click')
  } finally {
    note('opencode-complaints', s.complaints())
    await h.close()
    s.remove()
    rmSync(work, { recursive: true, force: true })
  }
})

test('Antigravity: a session open in an agy of somebody else, and the agent switched off', async () => {
  const s = stage()
  const h = await launchWithAgents(s, ['antigravity', 'codex', 'opencode'])
  let p = h.page
  let elsewhere: ReturnType<typeof spawn> | null = null
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    await sidebarSession(p, 'Add worktree switcher').click()
    await p.mouse.move(0, 0)
    await p.getByTestId('composer-agent').click()
    await p.getByTestId('composer-agent-antigravity').click()
    await expect(p.getByTestId('handover-writing')).toHaveCount(0)
    await p.getByTestId('handover-continue').click()
    await expect(p.getByTestId('handover-message')).toBeVisible()
    // Only a chat this app is not running can be somebody else's.
    await relaunchApiary(h)
    p = h.page
    await expect(p.getByTestId('session-tab')).toHaveCount(1)
    const id = execFileSync('sqlite3', ['-readonly', join(h.home, 'apiary.db'), "select session_id from session where provider = 'antigravity' and custom_title like 'CC to AG%'"], { encoding: 'utf8' }).trim()
    elsewhere = spawn('/bin/bash', ['-c', 'exec -a "$0" node -e "setTimeout(() => {}, 60000)" -- --conversation "$1"', join(h.home, 'elsewhere', 'agy'), id], { stdio: 'ignore' })
    await p.getByTestId('resume-button').click()
    await expect(p.getByTestId('conflict-dialog')).toContainText(`Another Antigravity process (pid ${String(elsewhere.pid)})`)
    await expect(p.getByTestId('conflict-fork')).toHaveCount(0)
    await shot(p, '6-antigravity-open-elsewhere')
    await p.getByTestId('conflict-cancel').click()

    await openSettings(h, 'provider-antigravity')
    await p.getByTestId('provider-switch-antigravity').click()
    await expect(p.getByTestId('provider-state-antigravity')).toContainText('Off')
    await p.keyboard.press('Escape')
    await expect(p.getByTestId('agent-off-note')).toContainText('Antigravity is switched off, so this chat can only be read.')
    await expect(p.getByTestId('view-toggle')).toHaveCount(0)
    await p.getByTestId('session-tab').click({ button: 'right' })
    await expect(p.getByTestId('context-menu-switch-on-agent')).toBeVisible()
    await expect(p.getByTestId('context-menu-reload')).toHaveCount(0)
    await shot(p, '7-antigravity-off')
  } finally {
    elsewhere?.kill('SIGKILL')
    await h.close()
    s.remove()
  }
})
