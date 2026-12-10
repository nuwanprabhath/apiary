import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ChatElicitation } from '@shared/domain/chat'
import { until } from './helpers'
import { openChat, play } from './questionFixture'

const FORM: ChatElicitation = {
  requestId: 'e1', serverName: 'apiary-playbooks', message: 'Following "Release": check the details.',
  fields: [
    { name: 'runner', title: 'Runner', default: 'nuwan-runner' },
    { name: 'branch', title: 'branch', default: '' },
  ],
}

async function show(): Promise<{ fake: Awaited<ReturnType<typeof openChat>>['fake']; sessionId: string }> {
  const opened = await openChat()
  play(opened.fake, opened.sessionId, { status: 'busy', elicitations: [FORM] })
  await expect.element(page.getByTestId('chat-elicitation')).toBeVisible()
  return opened
}

describe('An MCP server\'s form in the chat', () => {
  it('shows the server, the message and each field filled with its default, in place of the working line', async () => {
    await show()
    const card = page.getByTestId('chat-elicitation').element()
    expect(card.textContent).toContain('apiary-playbooks asks')
    expect(card.textContent).toContain('Following "Release": check the details.')
    expect(card.textContent).toContain('Runner')
    expect((page.getByTestId('chat-elicitation-field-runner').element() as HTMLInputElement).value).toBe('nuwan-runner')
    expect((page.getByTestId('chat-elicitation-field-branch').element() as HTMLInputElement).value).toBe('')
    expect(document.querySelector('[data-testid="chat-working"]')).toBeNull()
  })

  it('Accept sends the values as edited', async () => {
    const { fake, sessionId } = await show()
    await userEvent.fill(page.getByTestId('chat-elicitation-field-runner'), 'other-runner')
    await userEvent.fill(page.getByTestId('chat-elicitation-field-branch'), 'main')
    await userEvent.click(page.getByTestId('chat-elicitation-accept'))
    await until(() => fake.callsTo('chatElicitationAnswer').length === 1)
    expect(fake.callsTo('chatElicitationAnswer')).toEqual([[sessionId, 'e1', { action: 'accept', content: { runner: 'other-runner', branch: 'main' } }]])
  })

  it('Enter in a field accepts', async () => {
    const { fake, sessionId } = await show()
    await userEvent.click(page.getByTestId('chat-elicitation-field-branch'))
    await userEvent.keyboard('dev{Enter}')
    await until(() => fake.callsTo('chatElicitationAnswer').length === 1)
    expect(fake.callsTo('chatElicitationAnswer')).toEqual([[sessionId, 'e1', { action: 'accept', content: { runner: 'nuwan-runner', branch: 'dev' } }]])
  })

  it('Decline declines', async () => {
    const { fake, sessionId } = await show()
    await userEvent.click(page.getByTestId('chat-elicitation-decline'))
    await until(() => fake.callsTo('chatElicitationAnswer').length === 1)
    expect(fake.callsTo('chatElicitationAnswer')).toEqual([[sessionId, 'e1', { action: 'decline' }]])
  })

  it('Escape in the form declines', async () => {
    const { fake, sessionId } = await show()
    await userEvent.click(page.getByTestId('chat-elicitation-field-runner'))
    await userEvent.keyboard('{Escape}')
    await until(() => fake.callsTo('chatElicitationAnswer').length === 1)
    expect(fake.callsTo('chatElicitationAnswer')).toEqual([[sessionId, 'e1', { action: 'decline' }]])
  })

  it('the card goes when main drops the form (answered, cancelled, or the process ended)', async () => {
    const { fake, sessionId } = await show()
    play(fake, sessionId, { elicitations: [] })
    await until(() => document.querySelector('[data-testid="chat-elicitation"]') === null)
    expect(document.querySelector('[data-testid="chat-elicitation-accept"]')).toBeNull()
  })
})
