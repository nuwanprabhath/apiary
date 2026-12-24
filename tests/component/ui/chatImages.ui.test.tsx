import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { message } from '../fakeApiary'
import { sidebarSession, until } from '../helpers'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

/** A picture the size of a pasted screenshot. */
function screenshot(): string {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 700
  const draw = canvas.getContext('2d')
  if (draw !== null) {
    draw.fillStyle = '#3b6ea5'
    draw.fillRect(0, 0, 1200, 700)
    draw.fillStyle = '#ffffff'
    draw.fillRect(80, 80, 1040, 120)
  }
  return canvas.toDataURL('image/png')
}

const SHOTS = ['a', 'b', 'c'].map((name) => `/Users/u/Library/Application Support/apiary/pasted-images/${name}.png`)

describe('images pasted into a chat', () => {
  it('show under the words, sent and queued', async () => {
    const sessionId = asSessionId('99999999-9999-9999-9999-999999999999')
    const { fake } = await renderApp({
      settings: { transcriptChat: true },
      sessions: [{
        sessionId, title: 'Pasted two screenshots', projectPath: '/fixture/repo-c',
        messages: [message('u1', 'user', `Why is this section empty?\n${SHOTS.slice(0, 2).join('\n')}`), message('a1', 'assistant', 'I will look at both.')],
      }],
    }, (f) => { for (const shot of SHOTS) f.state.images.set(shot, screenshot()) })
    await userEvent.click(sidebarSession('Pasted two screenshots'))
    await until(() => document.querySelectorAll('[data-testid="chat-user"] .image-thumb img').length === 2)
    const state = { ...emptyChatState(sessionId), status: 'busy' as const, queued: [{ id: 'q1', text: `And this one?\n${SHOTS[2] ?? ''}`, sentAt: Date.now() }] }
    fake.state.chats.set(sessionId, state)
    fake.emit('chatChanged', { kind: 'full', state })
    await until(() => document.querySelector('[data-testid="chat-queued"] .image-thumb img') !== null)
    await reviewUi('chat pasted images')
  })
})
