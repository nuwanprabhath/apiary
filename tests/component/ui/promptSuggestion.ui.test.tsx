import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { renderApp } from '../renderApp'
import { sidebarSession, until } from '../helpers'
import { reviewUi } from './review'

/** claude's suggested next message, greyed in the empty message box. */
const TITLE = 'Fix CSV export bug'

describe('UI prompt suggestion', () => {
  it('a suggestion in the empty message box', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } })
    const sessionId = fake.state.sessions.find((s) => s.title === TITLE)!.sessionId
    await userEvent.click(sidebarSession(TITLE))
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    const next = { ...emptyChatState(asSessionId(sessionId)), status: 'idle' as const, promptSuggestion: 'run the export sweep again on the 56 workbooks and compare the BDR validator output' }
    fake.state.chats.set(sessionId, next)
    fake.emit('chatChanged', { kind: 'full', state: next })
    await until(() => document.querySelector('[data-testid="composer-input"]')?.getAttribute('data-suggestion') !== null)
    await reviewUi('prompt suggestion')
  })
})
