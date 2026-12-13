import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { message } from '../fakeApiary'
import { sidebarSession, until } from '../helpers'
import { reviewUi } from './review'

async function open(chat: boolean): Promise<void> {
  const { fake } = await renderApp({
    settings: { transcriptChat: chat },
    sessions: [{
      sessionId: 'nudged',
      title: 'Nudged session',
      projectPath: '/fixture/repo-c',
      messages: [
        message('u1', 'user', 'run the checks'),
        message('a1', 'assistant', 'Two pipelines failed. Want me to look into them?'),
        message('u2', 'user', '[From Regent] yes, look into them'),
      ],
    }],
  })
  fake.state.library = {
    ...fake.state.library,
    state: { ...fake.state.library.state, regentNudged: { nudged: new Date(2026, 11, 12, 9, 5).getTime() } },
  }
  fake.emit('libraryStateChanged', fake.state.library)
  await userEvent.click(sidebarSession('Nudged session'))
  await until(() => document.querySelector('[data-testid="regent-nudged"]') !== null && document.querySelector('[data-testid="tab-regent-nudged"]') !== null)
}

describe('From Regent', () => {
  it('from regent chat', async () => {
    await open(true)
    await reviewUi('from regent chat')
  })

  it('from regent transcript', async () => {
    await open(false)
    await reviewUi('from regent transcript')
  })
})
