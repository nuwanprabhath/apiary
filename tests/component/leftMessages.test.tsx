/** Messages a chat left behind when it ended (`QueuedMessage.left`). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { QueuedMessage } from '@shared/domain/chat'
import { openAgentChat, type AgentChat } from './agentWorld'

const rows = (): string[] => [...document.querySelectorAll('[data-testid="chat-queued"]')].map((r) => r.textContent)

async function ended(left: QueuedMessage['left']): Promise<AgentChat> {
  const chat = await openAgentChat({ provider: 'claude' })
  chat.play({ status: 'exited', error: 'claude stopped', queued: [{ id: 'q1', text: 'count the nests', sentAt: Date.now(), left }] })
  await expect.element(page.getByTestId('chat-queued')).toBeVisible()
  return chat
}

describe('a message left behind by a chat that ended', () => {
  it('never sent: it says so, and goes with the next message', async () => {
    const { fake } = await ended('unsent')
    expect(rows()[0]).toContain('Not sent. It goes with your next message')
    // Both need a chat that runs, or would send it twice.
    expect(document.querySelector('.chat-queued-send-btn')).toBeNull()
    await userEvent.type(page.getByTestId('composer-input'), 'hello again{Enter}')
    await expect.poll(rows).toEqual([expect.stringMatching(/count the nests\s*Queued/), expect.stringMatching(/hello again\s*Queued/)])
    expect(fake.callsTo('chatSend').map((c) => c[1])).toEqual(['hello again'])
  })

  it('perhaps read: it says so, and is sent again only when the person asks', async () => {
    const { fake } = await ended('unsure')
    expect(rows()[0]).toContain('May not have been read')
    await userEvent.type(page.getByTestId('composer-input'), 'hello again{Enter}')
    await expect.poll(rows).toEqual([expect.stringContaining('May not have been read'), expect.stringMatching(/hello again\s*Queued/)])
    await userEvent.click(page.getByTestId('chat-queued-send-again'))
    await expect.poll(rows).toEqual([expect.stringMatching(/hello again\s*Queued/), expect.stringMatching(/count the nests\s*Queued/)])
    expect(fake.callsTo('chatSend').map((c) => c[1])).toEqual(['hello again', 'count the nests'])
  })
})
