import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ASK_USER_QUESTION } from '@shared/askQuestion'
import { emptyChatState, type ChatPermissionRequest } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { HANDOVER_CLOSING_LINE, OUTSIDE_CONVERSATION_TEXT } from '@shared/domain/provider'
import { conversationGoneText } from '@shared/providers'
import { AGENT_TITLE, openAgentChat } from '../agentWorld'
import { until } from '../helpers'
import { reviewUi } from './review'

const shown = (testId: string): Promise<void> => expect.element(page.getByTestId(testId)).toBeVisible()

describe('UI: an Antigravity chat', () => {
  it('a note from the engine, a silent turn, and a stopped one', async () => {
    const { play } = await openAgentChat()
    play({
      status: 'busy', turnStartedAt: Date.now() - 50_000, quietSince: Date.now() - 45_000,
      live: [{ uuid: 'n1', role: 'assistant', timestampMs: null, isSidechain: false, blocks: [{ type: 'recap', text: OUTSIDE_CONVERSATION_TEXT }] }],
    })
    await shown('chat-quiet')
    await reviewUi('antigravity quiet with outside note', {})
    play({ status: 'idle', quietSince: null, ended: { reason: 'denied', error: null, resetsAtMs: null } })
    await shown('chat-turn-ending')
    await reviewUi('antigravity denied turn', {})
    play({ status: 'exited', ended: null, error: conversationGoneText('antigravity'), errorCode: 'conversation-gone' })
    await shown('chat-continue-new')
    await reviewUi('antigravity conversation gone', {})
    play({ error: 'zsh: command not found: agy', errorCode: 'program-not-found' })
    await shown('chat-set-up')
    await reviewUi('antigravity not found', {})
  })

  it('messages left behind by a chat that ended: one never sent, one in doubt', async () => {
    const { play } = await openAgentChat()
    const left = (id: string, text: string, how: 'unsent' | 'unsure') => ({ id, text, sentAt: Date.now(), left: how })
    play({ status: 'exited', error: 'Antigravity was not found', errorCode: 'program-not-found', queued: [left('q1', 'Is anyone there?', 'unsent')] })
    await shown('chat-queued')
    await reviewUi('message not sent', {})
    play({ status: 'exited', error: 'agy stopped (code 3)', errorCode: null, queued: [left('q2', 'Then count the nests as well, by species, and put the table in the readme.', 'unsure')] })
    await shown('chat-queued-send-again')
    await reviewUi('message in doubt', {})
  })

  it('a turn stopped by the usage limit, and one that failed with a long reason', async () => {
    const { play } = await openAgentChat()
    const now = Date.now()
    const notice = (text: string) => [{ uuid: 'w1', role: 'assistant' as const, timestampMs: now, isSidechain: false, blocks: [{ type: 'text' as const, text: `⚠ ${text}` }] }]
    const quota = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 76h33m33s.'
    play({ status: 'idle', live: notice(quota), ended: { reason: 'quota', error: quota, resetsAtMs: now + 76 * 3_600_000 } })
    await shown('chat-turn-ending')
    await reviewUi('antigravity limit with reset time', {})
    const failure = 'agent executor error: generating and executing: transport error (InvalidArgument, HTTP 400): Request contains an invalid argument.: INVALID_ARGUMENT (code 400): Request contains an invalid argument.'
    play({ live: notice(failure), ended: { reason: 'failed', error: failure, resetsAtMs: null } })
    await expect.poll(() => page.getByTestId('chat-turn-ending').element().textContent).toContain('could not finish')
    await reviewUi('antigravity failed turn', {})
  })

  it('a wait for another try, with a short and a long reason', async () => {
    const { play } = await openAgentChat()
    const wait = (reason: string): void => { play({ status: 'busy', turnStartedAt: Date.now() - 45_000, retry: { nextAtMs: Date.now() + 90_000, reason } }) }
    wait('Rate limit exceeded')
    await expect.poll(() => page.getByTestId('chat-working').element().textContent).toContain('Trying again in')
    await reviewUi('waiting to try again', {})
    wait('The provider is overloaded and asks its callers to wait before they try it again')
    await expect.poll(() => page.getByTestId('chat-working').element().textContent).toContain('overloaded')
    await reviewUi('waiting to try again with a long reason', {})
  })

  it('a question', async () => {
    const { play } = await openAgentChat()
    play({
      status: 'busy', turnStartedAt: Date.now(),
      permissions: [{
        requestId: 'r1', toolName: ASK_USER_QUESTION, description: '', canAlwaysAllow: false,
        input: { questions: [{ question: 'Which database should the export read from?', header: '', multiSelect: false, options: [{ label: 'SQLite', description: 'The file on disk' }, { label: 'Postgres', description: 'The shared server' }] }] },
      }],
    })
    await shown('chat-question-card')
    await reviewUi('antigravity question', {})
  })

  it('a permission with the agent\'s own choices, short and long', async () => {
    const { play } = await openAgentChat()
    const ask = (options: NonNullable<ChatPermissionRequest['options']>, terms: string[]) => {
      play({ status: 'busy', turnStartedAt: Date.now(), permissions: [{ requestId: 'r1', toolName: 'Bash', description: 'Install the packages', canAlwaysAllow: true, input: { command: 'pnpm install' }, options, terms }] })
    }
    ask([
      { id: 'once', kind: 'allow-once', label: 'Allow once' }, { id: 'always', kind: 'allow-always', label: 'Always allow' }, { id: 'reject', kind: 'reject-once', label: 'Reject' },
    ], ['Always allow lasts for this project, in every session: pnpm install *', 'Reject ends the turn.'])
    await shown('chat-permission')
    await reviewUi('permission with own choices', {})
    ask([
      { id: 'a', kind: 'allow-once', label: 'Allow this command once, with the network and the package folder open to it' },
      { id: 'b', kind: 'allow-always', label: 'Allow every command that starts with pnpm install in this project from now on' },
      { id: 'c', kind: 'unknown', label: 'Allow and let the reviewer decide the rest of this session' },
    ], [])
    await shown('chat-permission-unknown')
    await reviewUi('permission with long and unknown choices', {})
  })

  it('a handover note, folded and open', async () => {
    const { play } = await openAgentChat({
      arrange: (fake) => {
        const session = fake.state.sessions.find((s) => s.title === AGENT_TITLE)
        const from = fake.state.sessions.find((s) => s !== session)
        if (session !== undefined && from !== undefined) session.continuedFrom = from.sessionId
      },
    })
    play({ status: 'idle', live: [{ uuid: 'n2', role: 'user', timestampMs: null, isSidechain: false, blocks: [{ type: 'text', text: `Goal: ship the export.\n\n- quoted commas\n- newlines inside fields\n\n${HANDOVER_CLOSING_LINE}` }] }] })
    await shown('handover-message-toggle')
    await reviewUi('antigravity handover folded', {})
    await userEvent.click(page.getByTestId('handover-message-toggle'))
    await reviewUi('antigravity handover open', {})
  })

  it('a live chat while "Run sessions as a chat" is off', async () => {
    const { play } = await openAgentChat({
      settings: { transcriptChat: false },
      arrange: (fake) => {
        const id = asSessionId(fake.state.sessions.find((s) => s.title === AGENT_TITLE)?.sessionId ?? '')
        fake.state.chats.set(id, { ...emptyChatState(id, 'antigravity'), status: 'idle' })
      },
    })
    play({ status: 'busy', permissions: [{ requestId: 'r1', toolName: 'Bash', description: '', canAlwaysAllow: false, input: { command: 'npm test' } }] })
    await shown('chat-permission')
    await reviewUi('chat with the setting off asking permission', {})
    play({ status: 'exited', permissions: [], error: 'agy is not signed in' })
    await shown('chat-error')
    await reviewUi('chat with the setting off failed', {})
  })

  it('the menus and the schedule dialog', async () => {
    const { play } = await openAgentChat()
    play({ status: 'idle' })
    await reviewUi('antigravity mode menu', {
      open: async () => {
        if (document.querySelector('[data-testid="composer-mode-menu"]') === null) await userEvent.click(page.getByTestId('composer-mode'))
        await shown('composer-mode-menu')
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
    await userEvent.click(page.getByTestId('composer-commands'))
    await userEvent.click(page.getByText('Schedule a message…'))
    await shown('schedule-open-only')
    await reviewUi('antigravity schedule dialog', {})
  })

  it.each(['antigravity', 'claude'] as const)('%s at work, then done', async (provider) => {
    const { play } = await openAgentChat({ provider })
    play({ status: 'busy', turnStartedAt: Date.now() })
    await shown('chat-working')
    await reviewUi(`${provider} working line`, { widths: [1000] })
    play({ status: 'idle', lastTurn: { durationMs: 16_000, endedAt: Date.now() } })
    await shown('chat-status-turn')
    await reviewUi(`${provider} done line`, { widths: [1000] })
  })

  it('the working animation settings say it has its own', async () => {
    const { fake } = await openAgentChat()
    fake.emit('openSettingsDialog')
    await shown('settings-dialog')
    await userEvent.click(page.getByTestId('settings-nav-themes'))
    const picker = (): Element | null => document.querySelector('.settings-group:has(.busy-choices)')
    await until(() => picker()?.textContent?.includes('uses its own') === true)
    await reviewUi('working animation with antigravity', {
      widths: [1000],
      within: picker,
      open: async () => { picker()?.scrollIntoView({ block: 'start' }) },
    })
  })
})

