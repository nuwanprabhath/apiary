import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { must } from './must'

/**
 * A session that runs in its terminal, seen in the chat view: the message box names the model the
 * terminal runs on (the session file records it on every reply), and a chat that takes the session
 * over keeps that model unless another was picked.
 */
const TITLE = 'Fix CSV export bug'

async function openInTerminal(): Promise<{ fake: FakeApiary; sessionId: string }> {
  const { fake } = await renderApp({ settings: { transcriptChat: true } })
  await userEvent.click(sidebarSession(TITLE))
  await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
  const sessionId = must(fake.state.sessions.find((s) => s.title === TITLE)).sessionId
  const s = must(fake.state.sessions.find((x) => x.sessionId === sessionId))
  const reply: TranscriptMessage = {
    uuid: 'reply-opus', role: 'assistant', timestampMs: Date.now(), isSidechain: false,
    blocks: [{ type: 'text', text: 'Done.' }], model: 'claude-opus-5-5', effort: 'high',
  }
  s.messages = [...(s.messages ?? []), reply]
  fake.emit('treeChanged')
  await userEvent.click(page.getByTestId('resume-button'))
  await userEvent.click(page.getByTestId('view-transcript'))
  return { fake, sessionId }
}

describe('the model of a session running in its terminal', () => {
  it('shows the model and effort the terminal runs on, not a model picked for a chat', async () => {
    await openInTerminal()
    await expect.element(page.getByTestId('composer-model-pill')).toHaveTextContent('Opus 5.5High')
  })

  it('keeps that model and effort when the chat takes the session over', async () => {
    const { fake, sessionId } = await openInTerminal()
    await expect.element(page.getByTestId('composer-model-pill')).toHaveTextContent('Opus 5.5High')
    fake.state.terminalBusy.set(sessionId, { busy: false, backgroundTasks: 0 })
    await userEvent.fill(page.getByTestId('composer-input'), 'carry on')
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('chatStart').length === 1)
    expect(fake.callsTo('chatStart')).toEqual([[sessionId, { takeOver: true, model: 'claude-opus-5-5', effort: 'high' }]])
  })

  it('takes the session over on a model picked in the box instead', async () => {
    const { fake, sessionId } = await openInTerminal()
    await expect.element(page.getByTestId('composer-model-pill')).toHaveTextContent('Opus 5.5High')
    await userEvent.click(page.getByTestId('composer-model-pill'))
    await userEvent.click(page.getByTestId('composer-model-option').filter({ hasText: 'Sonnet' }))
    await expect.poll(() => document.querySelector('[data-testid="composer-model-pill"]')?.textContent).toBe('Sonnet')
    fake.state.terminalBusy.set(sessionId, { busy: false, backgroundTasks: 0 })
    await userEvent.fill(page.getByTestId('composer-input'), 'carry on')
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('chatStart').length === 1)
    expect(fake.callsTo('chatStart')).toEqual([[sessionId, { takeOver: true, model: 'sonnet' }]])
  })
})
