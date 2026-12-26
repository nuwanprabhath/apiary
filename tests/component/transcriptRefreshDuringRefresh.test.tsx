import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import { asSessionId } from '@shared/domain/ids'
import type { TranscriptPage } from '@shared/types'
import { renderApp } from './renderApp'
import { message, type FakeSession } from './fakeApiary'
import { sidebarSession, stays, until } from './helpers'

const TITLE = 'Busy terminal session'
const SESSION_ID = '77777777-7777-4777-8777-777777777777'

const session = (): FakeSession => ({
  sessionId: SESSION_ID, title: TITLE, projectPath: '/fixture/work-a', gitBranch: 'main',
  messages: [message('m0', 'user', 'first question'), message('m1', 'assistant', 'working on it')],
})

const shows = (text: string): boolean =>
  [...document.querySelectorAll('[data-testid="message"]')].some((r) => r.textContent?.includes(text) === true)

describe('a transcript that changes while it is being read', () => {
  // A message typed into a busy terminal from the chat view was written to the file while the view
  // was still reading the previous change; that change was dropped, the session went quiet, and the
  // message showed only after switching to the terminal and back.
  it('reads again once the read in flight lands, so the last write is not lost', async () => {
    const { fake } = await renderApp({ sessions: [session()] })
    await userEvent.click(sidebarSession(TITLE))
    await until(() => shows('working on it'))

    let release = (): void => {}
    const gate = new Promise<void>((r) => { release = r })
    // Answers with the file as it was when asked, then waits: the read in flight.
    fake.override('transcriptAfter', async (...args): Promise<TranscriptPage> => {
      fake.restore('transcriptAfter')
      const page = await fake.transcriptAfter(...args)
      await gate
      return page
    })
    const s = fake.state.sessions.find((x) => x.sessionId === SESSION_ID)!
    s.messages!.push(message('m2', 'assistant', 'ran 2 shell commands'))
    fake.emit('treeChanged')
    await expect.poll(() => fake.callsTo('transcriptAfter').length).toBeGreaterThan(0)

    s.messages!.push(message('m3', 'user', 'FYI just logged in to the app for you'))
    fake.emit('treeChanged')
    release()

    await expect.poll(() => shows('ran 2 shell commands')).toBe(true)
    await expect.poll(() => shows('FYI just logged in to the app for you')).toBe(true)
  })

  it('shows the new text of lines it holds when the file was rewritten, even while a read is in flight', async () => {
    const { fake } = await renderApp({ sessions: [session()] })
    await userEvent.click(sidebarSession(TITLE))
    await until(() => shows('working on it'))

    let release = (): void => {}
    const gate = new Promise<void>((r) => { release = r })
    fake.override('transcriptAfter', async (...args): Promise<TranscriptPage> => {
      fake.restore('transcriptAfter')
      const page = await fake.transcriptAfter(...args)
      await gate
      return page
    })
    const s = fake.state.sessions.find((x) => x.sessionId === SESSION_ID)!
    fake.emit('treeChanged')
    await expect.poll(() => fake.callsTo('transcriptAfter').length).toBeGreaterThan(0)

    s.messages!.splice(1, 1, message('m1', 'assistant', 'working on it, and finished'))
    fake.emit('treeChanged', { sessions: [asSessionId(SESSION_ID)], rewritten: true })
    release()
    await until(() => shows('working on it, and finished'))

    s.messages!.splice(0, 2)
    fake.emit('treeChanged', { sessions: [asSessionId(SESSION_ID)], rewritten: true })
    await until(() => !shows('first question') && !shows('and finished'))
  })

  /** What an erase does in main: the text goes from the file, the agent still has it, and the windows are told. */
  const erase = (fake: Awaited<ReturnType<typeof renderApp>>['fake']): void => {
    const s = fake.state.sessions.find((x) => x.sessionId === SESSION_ID)!
    s.agentKeeps = s.messages
    s.messages = []
    fake.emit('treeChanged', { sessions: [asSessionId(SESSION_ID)], rewritten: true })
  }
  const saysEmpty = (): boolean => document.querySelector('[data-testid="transcript-empty"]') !== null

  it('an erase leaves the open tab calmly empty, and only opening the session again brings the text back', async () => {
    const other = { ...session(), sessionId: '88888888-8888-4888-8888-888888888888', title: 'Another session', messages: [message('o', 'user', 'something else')] }
    const { fake } = await renderApp({ sessions: [session(), other] })
    await userEvent.click(sidebarSession(TITLE))
    await until(() => shows('working on it'))

    erase(fake)
    await until(saysEmpty)
    fake.emit('treeChanged')
    await stays(() => saysEmpty() && !shows('working on it'), 300, 'the erased text stays away')
    expect(document.querySelector('[data-testid="transcript-error"]')).toBeNull()

    await userEvent.click(sidebarSession('Another session'))
    await until(() => shows('something else'))
    await userEvent.click(sidebarSession(TITLE))
    await until(() => shows('working on it'))
  })

  it('an erase while the session is still being read brings nothing back', async () => {
    const { fake } = await renderApp({ sessions: [session()] })
    let release = (): void => {}
    const gate = new Promise<void>((r) => { release = r })
    fake.override('transcript', async (...args): Promise<TranscriptPage> => {
      fake.restore('transcript')
      const page = await fake.transcript(...args)
      await gate
      return page
    })
    await userEvent.click(sidebarSession(TITLE))
    await expect.poll(() => fake.callsTo('transcript').length).toBeGreaterThan(0)
    erase(fake)
    release()
    await until(saysEmpty)
    await stays(() => saysEmpty() && !shows('working on it'), 300, 'the erased text stays away')
  })
})
