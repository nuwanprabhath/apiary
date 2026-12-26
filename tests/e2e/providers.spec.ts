import { test, expect, type Locator } from '@playwright/test'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIRST_START_MS, importAll, launchApiary, relaunchApiary, sidebarSession, type Harness } from './helpers'
import { FAKE_PROVIDER_SETTINGS } from '../fixtures/fakeProviders'

/**
 * Two agents side by side, through the real app and the fakes only: `claude` is the fake chat (it
 * draws a terminal as claude does, and answers a chat in stream-json), `agy` is tests/fixtures/fake-agy.mjs.
 * Antigravity is switched on in the profile.
 * What agy was sent is read from the file the fake appends to (APIARY_FAKE_AGY_LOG), not from the screen.
 * Every test ends by checking agy was sent nothing the real one would refuse (FAKE_AGY_STATE).
 */
const FAKE_CLAUDE = fileURLToPath(new URL('../fixtures/fake-claude-chat.mjs', import.meta.url))
const ON = { ...FAKE_PROVIDER_SETTINGS, antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, enabled: true } }
const EDITED_LINE = 'Edited by the e2e spec: the parser is in src/main/csv.ts.'

// Room for each test's first wait on a started agent (`FIRST_START_MS`).
test.describe.configure({ timeout: 120_000 })

let h: Harness
let inbox: string
let agyState: string

interface Sent { method?: string; result?: unknown; params?: { prompt?: { text?: string }[] } }

/** Every line Apiary sent agy, parsed, in order. */
function sentToAgy(): Sent[] {
  if (!existsSync(inbox)) return []
  return readFileSync(inbox, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Sent)
}

function promptTexts(): string[] {
  return sentToAgy()
    .filter((m) => m.method === 'session/prompt')
    .flatMap((m) => (m.params?.prompt ?? []).map((part) => part.text ?? ''))
}

async function launch(): Promise<void> {
  inbox = test.info().outputPath('agy-inbox.jsonl')
  rmSync(inbox, { force: true })
  agyState = test.info().outputPath('agy-state')
  rmSync(agyState, { recursive: true, force: true })
  h = await launchApiary({
    claudeBin: FAKE_CLAUDE,
    settings: { transcriptChat: true, providers: ON },
    extraEnv: {
      FAKE_AGY_SAMPLE: 'permission-allow-deny-command',
      APIARY_FAKE_AGY_LOG: inbox,
      FAKE_AGY_STATE: agyState,
    },
  })
  await importAll(h.page)
  await h.page.getByTestId('sidebar-refresh').click()
}

test.afterEach(async () => {
  await h.close()
  const complaints = join(agyState, 'complaints')
  expect(existsSync(complaints) ? readFileSync(complaints, 'utf8') : '', 'agy was sent what the real one would refuse').toBe('')
})

/** The box holds the note to send: the draft has come, which also starts the writer, and the writer has finished or declined. */
async function noteWritten(): Promise<void> {
  await expect(h.page.getByTestId('handover-text')).not.toHaveValue('', { timeout: FIRST_START_MS })
  await expect(h.page.getByTestId('handover-writing')).toHaveCount(0, { timeout: FIRST_START_MS })
}

/** The folder group `work-a`, whose "+" starts a session in that folder. */
function workA(): Locator {
  return h.page.locator(
    'li[data-testid="project-group"]:has(> div > button[data-testid="project-toggle"] .project-label:text-is("work-a"))',
  )
}

test('an Antigravity chat runs beside a Claude terminal, and its permission card is answered in the chat', { tag: '@smoke' }, async () => {
  await launch()

  // A Claude chat on the left, then a Claude terminal beside it on the right.
  await sidebarSession(h.page, 'Fix CSV export bug').click()
  await h.page.mouse.move(0, 0)
  // Asked each time: a relaunch replaces the page.
  const columns = (): Locator => h.page.getByTestId('session-column')
  const chat = columns().first()
  await expect(chat.getByTestId('chat-timeline')).toBeVisible()

  await h.page.getByTestId('session-tab-split').click()
  await workA().getByTestId('new-session-button').click()
  await h.page.getByRole('menuitem', { name: 'New Claude session here' }).click()
  await expect(columns()).toHaveCount(2)
  // The app has one terminal, the Claude one; the chat is scoped to its own column.
  const terminal = h.page.getByTestId('terminal-session')
  await expect(terminal).toBeVisible()
  await expect(terminal).toContainText('fake claude is up', { timeout: FIRST_START_MS })

  // The chat's agent is switched to Antigravity: the linked chat opens where the chat was.
  await chat.getByTestId('composer-agent').click()
  await h.page.getByTestId('composer-agent-antigravity').click()
  await noteWritten()
  await h.page.getByTestId('handover-continue').click()
  await expect(chat.getByTestId('composer-agent')).toContainText('Antigravity', { timeout: FIRST_START_MS })
  await expect(terminal).toBeVisible()

  // Both take a message. The Claude terminal first: its line is typed and echoed.
  await terminal.locator('.xterm-helper-textarea').focus()
  await h.page.keyboard.type('hello from the Claude terminal\n')
  await expect(terminal).toContainText('hello from the Claude terminal')

  // The Antigravity chat asks for a permission, answered in the chat, and the turn goes on.
  await chat.getByTestId('composer-input').fill('Create file hello.txt containing hi')
  await chat.getByTestId('composer-input').press('Enter')
  await expect(chat.getByTestId('chat-permission')).toBeVisible({ timeout: FIRST_START_MS })
  await chat.getByTestId('chat-permission-allow').click()
  await expect(chat.getByTestId('chat-permission')).toHaveCount(0)
  await expect(chat.getByTestId('chat-tool').last()).toHaveAttribute('data-status', 'ok', { timeout: FIRST_START_MS })
  await expect.poll(() => sentToAgy().filter((m) => m.method === undefined).map((m) => m.result))
    .toEqual([{ outcome: { outcome: 'selected', optionId: 'allow' } }])
  await expect(terminal).toContainText('hello from the Claude terminal')

  // Both agents' tabs come back after a restart, each in its pane. The switch took the right pane's
  // copy along and the new terminal wrote no session, so a Claude session is opened there first.
  await columns().last().getByTestId('session-tab').last().click()
  await sidebarSession(h.page, 'Add worktree switcher').click()
  await expect(columns().last().getByTestId('session-title')).toHaveText('Add worktree switcher')
  await relaunchApiary(h)
  await expect(columns()).toHaveCount(2)
  await expect(columns().first().getByTestId('composer-agent')).toContainText('Antigravity', { timeout: FIRST_START_MS })
  await expect(columns().first().getByTestId('chat-timeline')).toContainText('Create file hello.txt containing hi')
  await expect(columns().last().getByTestId('session-title')).toHaveText('Add worktree switcher')
})

test('switching a chat to Antigravity opens a linked chat with the edited note sent', async () => {
  await launch()
  await sidebarSession(h.page, 'Fix CSV export bug').click()
  await h.page.mouse.move(0, 0)
  await expect(h.page.getByTestId('chat-timeline')).toBeVisible()

  await h.page.getByTestId('composer-agent').click()
  await h.page.getByTestId('composer-agent-antigravity').click()
  await expect(h.page.getByTestId('provider-switch-dialog')).toBeVisible()
  await noteWritten()

  // One line of the note is edited, and the rest is left as it was.
  const note = h.page.getByTestId('handover-text')
  const lines = (await note.inputValue()).split('\n')
  lines[0] = EDITED_LINE
  await note.fill(lines.join('\n'))
  await h.page.getByTestId('handover-continue').click()

  // The linked chat is in the same place: its agent is Antigravity, and the note is folded at the top.
  await expect(h.page.getByTestId('composer-agent')).toContainText('Antigravity', { timeout: FIRST_START_MS })
  await expect(h.page.getByTestId('handover-message')).toBeVisible({ timeout: FIRST_START_MS })
  await h.page.getByTestId('handover-message-toggle').click()
  await expect(h.page.getByTestId('handover-message')).toContainText(EDITED_LINE)
  await expect(h.page.getByTestId('session-link-back')).toContainText('Fix CSV export bug')

  // What agy received: the edited line, sent as the first prompt of the new conversation.
  await expect.poll(() => promptTexts().some((text) => text.includes(EDITED_LINE)), { timeout: FIRST_START_MS }).toBe(true)
})
