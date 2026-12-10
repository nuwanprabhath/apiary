import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { FOLLOWING_TOOL, followingHeader, type FollowOutcome } from '@shared/playbooks/followingHeader'
import { fillText } from '@shared/playbooks/fillIns'
import type { Playbook } from '@shared/playbooks/types'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'
import { REVIEW } from './playbookFixtures'

const TITLE = 'Ship the export'
const SESSION = 'aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa'
const RESULT_AT = Date.parse('2026-12-10T14:02:00.000Z')
const BODY = `Follow these instructions now:\n\n${fillText(REVIEW.text, { runner: 'nuwan-runner' })}`

const said = (uuid: string, role: 'user' | 'assistant', blocks: TranscriptMessage['blocks'], timestampMs: number | null = null): TranscriptMessage =>
  ({ uuid, role, timestampMs, isSidechain: false, blocks })

const CALL = said('f-a1', 'assistant', [{ type: 'tool_use', id: 'toolu_f1', name: FOLLOWING_TOOL, input: { name: REVIEW.name } }])

function followed(outcome: FollowOutcome, updated = REVIEW.updatedAt, values: Record<string, string> = { runner: 'nuwan-runner' }): TranscriptMessage[] {
  const header = followingHeader({ id: REVIEW.id, name: REVIEW.name, updated, outcome, values })
  return [
    said('f-u0', 'user', [{ type: 'text', text: 'ship it' }]),
    CALL,
    said('f-u1', 'user', [{ type: 'tool_result', toolUseId: 'toolu_f1', isError: false, content: `${header}\n\n${BODY}` }], RESULT_AT),
  ]
}

async function open(messages: TranscriptMessage[], o: { chat?: boolean; playbooks?: Playbook[] } = {}) {
  const { fake } = await renderApp({
    settings: { transcriptChat: o.chat ?? true },
    library: { hideToolCallIo: true },
    playbooks: o.playbooks ?? [REVIEW],
    sessions: [{ sessionId: SESSION, title: TITLE, projectPath: '/fixture/work-a', gitBranch: 'main', messages }],
  })
  await userEvent.click(sidebarSession(TITLE))
  await expect.element(page.getByTestId('following-row')).toBeVisible()
  return fake
}

const rowText = (): string => page.getByTestId('following-row').element().textContent

describe('the "Following" row', () => {
  it('reads the playbook, its fill-ins, the time and Show text, and survives hidden tool calls', async () => {
    await open(followed('accepted'))
    expect(rowText()).toMatch(/^Following Review my MR·runner: nuwan-runner·\S.*·Show text$/)
    expect(document.querySelector('[data-testid="following-text"]')).toBeNull()
    await userEvent.click(page.getByTestId('following-show-text'))
    await expect.element(page.getByTestId('following-text')).toBeVisible()
    expect(page.getByTestId('following-text').element().textContent).toContain('run them in nuwan-runner and once they pass')
    expect(document.querySelector('[data-testid="following-send-new"]')).toBeNull()
  })

  it('shows at most three fill-ins, each cut to 24 characters', async () => {
    await open(followed('accepted', REVIEW.updatedAt, { a: '1', b: '2', c: 'a value much longer than twenty-four', d: '4' }))
    expect(rowText()).toContain('a: 1·b: 2·c: a value much longer tha…')
    expect(rowText()).not.toContain('d: 4')
  })

  it.each([
    ['declined', 'Not started Review my MR (declined)'],
    ['paused', 'Not started Review my MR (paused)'],
  ] as const)('a %s follow reads "%s"', async (outcome, line) => {
    await open(followed(outcome, REVIEW.updatedAt, {}))
    expect(rowText()).toBe(line)
  })

  it('a follow no one was asked about says so', async () => {
    await open(followed('unasked'))
    expect(rowText()).toContain('·no one was asked')
  })

  it('a call still waiting for its result reads "Following <name>…"', async () => {
    await open([CALL])
    expect(rowText()).toBe('Following Review my MR…')
  })

  it('a playbook removed since says so', async () => {
    await open(followed('accepted'), { playbooks: [] })
    await expect.poll(rowText).toContain('·removed since')
  })

  it('a playbook edited since offers its new version, filled with the same values, through the chat', async () => {
    const edited: Playbook = { ...REVIEW, text: 'Run e2e on {{runner}} twice.', updatedAt: new Date(Date.parse(REVIEW.updatedAt) + 60_000).toISOString() }
    const fake = await open(followed('accepted'), { playbooks: [edited] })
    await expect.poll(rowText).toContain('·edited since it started')
    await userEvent.click(page.getByTestId('following-send-new'))
    await until(() => fake.callsTo('chatSend').length === 1)
    expect(fake.callsTo('chatSend')[0]?.[1]).toBe('The playbook "Review my MR" changed; follow this version instead:\n\nRun e2e on nuwan-runner twice.')
  })

  it('in the transcript view, the call and its result are one row, and the new version goes to the terminal', async () => {
    const edited: Playbook = { ...REVIEW, updatedAt: new Date(Date.parse(REVIEW.updatedAt) + 60_000).toISOString() }
    const fake = await open(followed('accepted'), { chat: false, playbooks: [edited] })
    expect(document.querySelectorAll('[data-testid="following-row"]')).toHaveLength(1)
    expect(page.getByTestId('transcript').element().textContent).not.toContain('apiary-playbook')
    // The prompt and the call: the message that only carried the result is not an empty "You".
    expect(document.querySelectorAll('[data-testid="message"]')).toHaveLength(2)
    await userEvent.click(page.getByTestId('following-send-new'))
    await until(() => fake.callsTo('sendPrompt').length === 1)
    expect(String(fake.callsTo('sendPrompt')[0]?.[1])).toContain('The playbook "Review my MR" changed; follow this version instead:')
  })
})
