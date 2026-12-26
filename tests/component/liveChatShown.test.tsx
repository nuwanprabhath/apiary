/** A session with a live chat is drawn as that chat, with default settings ("Run sessions as a chat" off). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asPtyId, asSessionId } from '@shared/domain/ids'
import type { HandoverDraft } from '@shared/domain/provider'
import { requestProviderSwitch } from '../../src/renderer/state/providerSwitchStore'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import type { FakeApiary } from './fakeApiary'
import { sidebarSession, until } from './helpers'
import { withProviders } from './providerFixtures'
import { renderApp } from './renderApp'

const NEW_ID = 'aaaaaaaa-0000-0000-0000-000000000002'
const ASKING: Partial<ChatState> = {
  status: 'busy',
  permissions: [{ requestId: 'r1', toolName: 'Bash', description: '', canAlwaysAllow: false, input: { command: 'ls' } }],
}

/** What main would push: the chat's state, to whoever shows the session. */
function play(fake: FakeApiary, id: string, patch: Partial<ChatState>): void {
  const sessionId = asSessionId(id)
  const state: ChatState = { ...emptyChatState(sessionId, 'antigravity'), status: 'idle', ...fake.state.chats.get(sessionId), ...patch }
  fake.state.chats.set(sessionId, state)
  fake.emit('chatChanged', { kind: 'full', state })
}

/** "Continue in Antigravity…" from a Claude session, the new chat already asking to run a tool. */
async function continueInAntigravity(): Promise<FakeApiary> {
  const draft: HandoverDraft = { from: STD.csv.id, text: 'The note', carried: 'whole', writer: null, noWriterReason: null }
  const { fake } = await renderApp({}, (f) => {
    withProviders({}, {})(f)
    f.override('sessionHandover', async () => draft)
    f.override('sessionSwitchProvider', async () => {
      f.state.sessions.push({ sessionId: NEW_ID, title: 'Carried over', projectPath: '/fixture/work-a', provider: 'antigravity' })
      f.state.imported.add(NEW_ID)
      play(f, NEW_ID, ASKING)
      return { session: { ptyId: asPtyId('new:2'), cwd: '/fixture/work-a', label: 'work-a', provider: 'antigravity', sessionId: asSessionId(NEW_ID) }, unsentNote: null, error: null }
    })
  })
  expect((await fake.settingsGet()).transcriptChat).toBe(false)
  await userEvent.click(sidebarSession(STD.csv.title))
  await userEvent.hover(page.getByTestId('session-title'))
  requestProviderSwitch(STD.csv.id, 'antigravity')
  await userEvent.click(page.getByTestId('handover-continue'))
  await expect.element(page.getByTestId('session-title')).toMatchTextContent('Carried over')
  return fake
}

describe('a live chat while "Run sessions as a chat" is off', () => {
  it('a chat carried over to another agent shows its permission request, which can be answered', async () => {
    const fake = await continueInAntigravity()
    await userEvent.click(page.getByTestId('chat-permission-allow'))
    await until(() => fake.callsTo('chatRespond').length === 1)
    expect(fake.callsTo('chatRespond')[0]).toEqual([NEW_ID, 'r1', { behavior: 'allow' }])
  })

  it('what is typed there goes to the chat, which keeps running', async () => {
    const fake = await continueInAntigravity()
    await userEvent.fill(page.getByTestId('composer-input'), 'and the tests')
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('chatSend').length === 1)
    expect(fake.callsTo('chatSend')[0]).toEqual([NEW_ID, 'and the tests'])
    expect(fake.callsTo('resume')).toHaveLength(0)
    expect(fake.callsTo('sendPrompt')).toHaveLength(0)
  })

  it('a chat main starts on an open session takes its place, and a failure that ends it stays in words', async () => {
    const { fake } = await renderApp()
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.hover(page.getByTestId('session-title'))
    await expect.element(page.getByTestId('transcript')).toBeVisible()
    expect(document.querySelector('[data-testid="chat-timeline"]')).toBeNull()
    play(fake, STD.csv.id, ASKING)
    await expect.element(page.getByTestId('chat-permission')).toBeVisible()
    play(fake, STD.csv.id, { status: 'exited', permissions: [], error: 'it is not signed in' })
    await expect.element(page.getByTestId('chat-error')).toMatchTextContent('it is not signed in')
  })

  it('a chat that ends with nothing wrong gives the plain transcript back', async () => {
    const { fake } = await renderApp()
    await userEvent.click(sidebarSession(STD.csv.title))
    await userEvent.hover(page.getByTestId('session-title'))
    play(fake, STD.csv.id, { status: 'idle' })
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    play(fake, STD.csv.id, { status: 'exited' })
    await expect.element(page.getByTestId('chat-timeline')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('transcript')).toBeVisible()
  })
})
