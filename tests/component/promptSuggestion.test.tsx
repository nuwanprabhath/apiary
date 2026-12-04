import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ChatState } from '@shared/domain/chat'
import { emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'
import type { FakeApiary } from './fakeApiary'

/** claude's suggested next message: greyed in the empty message box of an idle chat, and Tab takes it. */
const TITLE = 'Fix CSV export bug'
const SUGGESTION = 'make it accept any number of arguments'

async function openChat(extra: Partial<ChatState>): Promise<{ fake: FakeApiary; sessionId: string; box: HTMLTextAreaElement }> {
  const { fake } = await renderApp({ settings: { transcriptChat: true } })
  const sessionId = fake.state.sessions.find((s) => s.title === TITLE)!.sessionId
  await userEvent.click(sidebarSession(TITLE))
  await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
  push(fake, sessionId, extra)
  const box = document.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')!
  return { fake, sessionId, box }
}

function push(fake: FakeApiary, sessionId: string, extra: Partial<ChatState>): void {
  const next = { ...emptyChatState(asSessionId(sessionId)), status: 'idle' as const, ...extra }
  fake.state.chats.set(sessionId, next)
  fake.emit('chatChanged', { kind: 'full', state: next })
}

describe('a suggested next message', () => {
  it('shows greyed in the empty box, and Tab fills it in without sending', async () => {
    const { fake, box } = await openChat({ promptSuggestion: SUGGESTION })
    await until(() => box.placeholder.startsWith(SUGGESTION))
    expect(box.placeholder).toContain('Tab')
    expect(box.value).toBe('')
    await userEvent.click(box)
    await userEvent.keyboard('{Tab}')
    await until(() => box.value === SUGGESTION)
    expect(document.activeElement).toBe(box)
    expect(fake.callsTo('chatSend')).toEqual([])
  })

  it('goes once you type, and Tab then moves focus as usual', async () => {
    const { box } = await openChat({ promptSuggestion: SUGGESTION })
    await until(() => box.placeholder.startsWith(SUGGESTION))
    await userEvent.click(box)
    await userEvent.keyboard('fix the')
    await until(() => box.getAttribute('data-suggestion') === null)
    await userEvent.keyboard('{Tab}')
    expect(box.value).toBe('fix the')
  })

  it('is not offered while claude works, nor once the chat has none', async () => {
    const { fake, sessionId, box } = await openChat({ promptSuggestion: SUGGESTION })
    await until(() => box.placeholder.startsWith(SUGGESTION))
    push(fake, sessionId, { status: 'busy', promptSuggestion: SUGGESTION })
    await until(() => box.placeholder.startsWith('Queue another message'))
    push(fake, sessionId, { promptSuggestion: null })
    await until(() => box.placeholder.startsWith('Message Claude'))
    await userEvent.click(box)
    await userEvent.keyboard('{Tab}')
    expect(box.value).toBe('')
  })
})
