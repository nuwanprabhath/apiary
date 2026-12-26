import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ASK_USER_QUESTION } from '@shared/askQuestion'
import { CONVERSATION_GONE_TEXT, HANDOVER_CLOSING_LINE, OUTSIDE_CONVERSATION_TEXT } from '@shared/domain/provider'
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
    play({ status: 'idle', quietSince: null, ended: { reason: 'denied', error: null } })
    await shown('chat-turn-ending')
    await reviewUi('antigravity denied turn', {})
    play({ status: 'exited', ended: null, error: CONVERSATION_GONE_TEXT })
    await shown('chat-continue-new')
    await reviewUi('antigravity conversation gone', {})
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

