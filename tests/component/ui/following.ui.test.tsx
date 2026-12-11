import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { FOLLOWING_TOOL, followingHeader, type FollowOutcome } from '@shared/playbooks/followingHeader'
import type { Playbook } from '@shared/playbooks/types'
import { renderApp } from '../renderApp'
import { sidebarSession, until } from '../helpers'
import { MAINTAINER_PLAYBOOKS, PARATOO, READY, REVIEW } from '../playbookFixtures'
import { reviewUi } from './review'

/** The "Following" row in each state, in the chat and the transcript, wide and in a split pane; the chip, its menu and its restart note. */
const TITLE = 'Field app export'
const SESSION = 'cccccccc-4444-4444-8444-cccccccccccc'
const GONE = '9c4a6f5d-4e31-4f4d-8a01-5d8e1f2a3b44'
const T0 = Date.parse('2026-12-10T14:00:00.000Z')

const said = (uuid: string, role: 'user' | 'assistant', blocks: TranscriptMessage['blocks'], timestampMs: number | null = null): TranscriptMessage =>
  ({ uuid, role, timestampMs, isSidechain: false, blocks })

/** One `following` call and, unless it is still running, its result. */
function follow(n: number, p: Pick<Playbook, 'id' | 'name' | 'updatedAt'>, outcome: FollowOutcome | null, values: Record<string, string> = {}): TranscriptMessage[] {
  const id = `toolu_f${String(n)}`
  const call = said(`a${String(n)}`, 'assistant', [{ type: 'tool_use', id, name: FOLLOWING_TOOL, input: { name: p.name } }])
  if (outcome === null) return [call]
  const header = followingHeader({ id: p.id, name: p.name, updated: p.updatedAt, outcome, values })
  const body = outcome === 'declined' ? 'The user declined; do not follow it.' : 'Follow these instructions now:\n\nRun the linter, squash, push and open the MR as a draft.'
  return [call, said(`r${String(n)}`, 'user', [{ type: 'tool_result', toolUseId: id, isError: false, content: `${header}\n\n${body}` }], T0 + n * 60_000)]
}

const EDITED = { ...REVIEW, updatedAt: new Date(Date.parse(REVIEW.updatedAt) - 3_600_000).toISOString() }
const MESSAGES: TranscriptMessage[] = [
  said('u0', 'user', [{ type: 'text', text: 'Ship the export feature' }], T0),
  ...follow(1, READY, 'accepted'),
  ...follow(2, EDITED, 'accepted', { runner: 'nuwan-runner-with-a-much-longer-name', branch: 'feature/field-app-export', channel: '#reviews', extra: 'x' }),
  ...follow(3, READY, 'unasked'),
  ...follow(4, REVIEW, 'declined'),
  ...follow(5, REVIEW, 'paused'),
  ...follow(6, { id: GONE, name: 'Post the release notes', updatedAt: READY.updatedAt }, 'accepted'),
  ...follow(7, READY, null),
]

async function open(o: { chat?: boolean; messages?: TranscriptMessage[]; launchedWith?: boolean } = {}): Promise<void> {
  await renderApp({
    settings: { transcriptChat: o.chat ?? true },
    library: { hideToolCallIo: true },
    playbooks: MAINTAINER_PLAYBOOKS,
    sessions: [{ sessionId: SESSION, title: TITLE, projectPath: '/fixture/work-a', gitBranch: 'main', messages: o.messages ?? MESSAGES }],
  }, (f) => { f.state.playbookSessions.set(SESSION, { project: PARATOO, launchedWith: o.launchedWith ?? true }) })
  await userEvent.click(sidebarSession(TITLE))
  await until(() => document.querySelector('[data-testid="playbooks-chip"]') !== null)
}

async function showText(): Promise<void> {
  const toggle = document.querySelector<HTMLButtonElement>('[data-testid="following-show-text"][aria-expanded="false"]')
  if (toggle !== null) await userEvent.click(toggle)
}

/** Opens the menu where the chip shows; in the narrowest row (the 620 px window) the chip gives way, so there is no menu. */
async function openChipMenu(): Promise<void> {
  if (document.querySelector('[data-testid="playbooks-start-menu"]') !== null) return
  if (document.querySelector<HTMLElement>('[data-testid="playbooks-chip"]')?.checkVisibility() !== true) return
  if (document.querySelector('[data-testid="playbooks-menu"]') === null) await userEvent.click(page.getByTestId('playbooks-chip').first())
  await userEvent.click(page.getByTestId('playbooks-start').first())
  await until(() => document.querySelector('[data-testid="playbooks-start-menu"]') !== null)
}

describe('UI: the "Following" row and the playbooks chip', () => {
  it('every state of the row in the chat', async () => {
    await open()
    await until(() => document.querySelectorAll('[data-testid="following-row"]').length === 7)
    await reviewUi('following rows chat', { widths: [1400], height: 800, open: showText })
  })

  it('every state of the row in the transcript view', async () => {
    await open({ chat: false })
    await until(() => document.querySelectorAll('[data-testid="following-row"]').length === 7)
    await reviewUi('following rows transcript', { widths: [1400], height: 800 })
  })

  it('the rows in a split pane', async () => {
    await open()
    await userEvent.click(page.getByTestId('session-tab-split').first())
    await until(() => document.querySelectorAll('[data-testid="following-row"]').length === 14)
    await reviewUi('following rows narrow pane', { widths: [1000], height: 800 })
  })

  it('the chip menu open, with "Start one now…" open', async () => {
    await open()
    await reviewUi('playbooks chip menu', { widths: [900, 1400], height: 700, open: openChipMenu })
  })

  it('the chip of a session whose claude started before its playbooks', async () => {
    await open({ chat: false, launchedWith: false, messages: [] })
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    await until(() => document.querySelector('[data-testid="playbooks-chip"]')?.textContent === 'Playbooks apply after a restart')
    await reviewUi('playbooks chip restart note', { widths: [900, 1400] })
  })

  it('the chip menu of a session whose claude started before its playbooks: the note and Refresh', async () => {
    await open({ chat: false, launchedWith: false, messages: [] })
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    await until(() => document.querySelector('[data-testid="playbooks-chip"]')?.textContent === 'Playbooks apply after a restart')
    await reviewUi('playbooks chip restart menu', {
      widths: [900, 1400],
      open: async () => {
        if (document.querySelector('[data-testid="playbooks-menu"]') !== null) return
        const chip = document.querySelector<HTMLElement>('[data-testid="playbooks-chip"]')
        if (chip?.checkVisibility() !== true) return
        chip.click()
        await until(() => document.querySelector('[data-testid="playbooks-refresh"]') !== null)
      },
    })
  })
})
