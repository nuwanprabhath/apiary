import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { TerminalQuestion } from '@shared/terminalQuestion'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'

/**
 * A question Claude asks in a session running in its terminal reaches the chat only as an
 * AskUserQuestion call in the session file; with tool calls hidden it vanished and the chat showed
 * nothing but "Thought" rows while the terminal waited (seen on 2.1.337, started in the terminal
 * and switched to the chat).
 */
const TITLE = 'Ticket implementation'
const QUESTION = 'Should the Add zone button also be hidden?'
const INPUT = {
  questions: [{
    question: QUESTION,
    header: 'Zone buttons',
    multiSelect: false,
    options: [
      { label: 'Fields only (Recommended)', description: 'Do what the ticket asks.' },
      { label: 'Also hide Add zone', description: 'Wider blast radius.' },
    ],
  }],
}

const said = (uuid: string, role: 'user' | 'assistant', blocks: TranscriptMessage['blocks']): TranscriptMessage =>
  ({ uuid, role, timestampMs: null, isSidechain: false, blocks })

const ASKED: TranscriptMessage[] = [
  said('q-u1', 'user', [{ type: 'text', text: 'implement the ticket' }]),
  said('q-a1', 'assistant', [{ type: 'thinking', text: 'Two scope decisions.' }]),
  said('q-a2', 'assistant', [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: INPUT }]),
]
const ANSWERED: TranscriptMessage[] = [
  ...ASKED,
  said('q-u2', 'user', [{
    type: 'tool_result', toolUseId: 'toolu_q1', isError: false,
    content: `Your questions have been answered: "${QUESTION}"="Fields only (Recommended)". You can now continue with these answers in mind.`,
  }]),
]

async function open(messages: TranscriptMessage[]): Promise<Awaited<ReturnType<typeof renderApp>>['fake']> {
  const { fake } = await renderApp({
    settings: { transcriptChat: true },
    library: { hideToolCallIo: true },
    sessions: [{ sessionId: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', title: TITLE, projectPath: '/fixture/work-a', gitBranch: 'main', messages }],
  })
  await userEvent.click(sidebarSession(TITLE))
  return fake
}

const text = (): string => document.querySelector('[data-testid="chat-asked"]')?.textContent ?? ''

describe('a question Claude asked, with tool calls hidden', () => {
  it('in a session running in its terminal, shows its options and the way to answer it there', async () => {
    await open(ASKED)
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    await expect.element(page.getByTestId('chat-asked')).toBeVisible()
    expect(text()).toContain(QUESTION)
    expect(text()).toContain('Fields only (Recommended)')
    expect(text()).toContain('Also hide Add zone')
    await userEvent.click(page.getByTestId('chat-asked-open'))
    await expect.element(page.getByTestId('transcript')).not.toBeVisible()
  })

  it('once answered, shows the answer chosen and no options', async () => {
    await open(ANSWERED)
    await expect.element(page.getByTestId('chat-asked-answer')).toBeVisible()
    expect(page.getByTestId('chat-asked-answer').element().textContent).toBe('→ Fields only (Recommended)')
    expect(text()).not.toContain('Also hide Add zone')
    expect(document.querySelector('[data-testid="chat-asked-open"]')).toBeNull()
  })

  it('while the session\'s own chat asks it, only the question card shows it', async () => {
    const fake = await open(ASKED)
    await until(() => document.querySelector('[data-testid="chat-asked"]') !== null)
    const sessionId = fake.state.sessions.find((s) => s.title === TITLE)!.sessionId
    const next: ChatState = {
      ...emptyChatState(asSessionId(sessionId)), status: 'busy',
      permissions: [{ requestId: 'p1', toolName: 'AskUserQuestion', description: '', input: INPUT, canAlwaysAllow: false }],
    }
    fake.state.chats.set(sessionId, next)
    fake.emit('chatChanged', { kind: 'full', state: next })
    await expect.element(page.getByTestId('chat-question-card')).toBeVisible()
    await until(() => document.querySelector('[data-testid="chat-asked"]') === null)
  })
})

/** What main reads off the picker on the terminal's screen while Claude waits: the session file has
 *  no trace of the question until it is answered (measured on 2.1.334). */
const ON_SCREEN: TerminalQuestion = {
  tabs: [{ label: 'Colour', done: false }, { label: 'Placement', done: false }],
  question: 'Which colour should the button be?',
  options: [{ key: '1', label: 'Red', description: 'A bold colour.' }, { key: '2', label: 'Blue', description: 'A calm colour.' }],
}

describe('a question Claude is asking in the terminal, not yet in the session file', () => {
  async function openRunning(): Promise<(q: TerminalQuestion | null) => void> {
    const fake = await open([said('t-u1', 'user', [{ type: 'text', text: 'implement the ticket' }])])
    const sessionId = fake.state.sessions.find((s) => s.title === TITLE)!.sessionId
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    let question: TerminalQuestion | null = null
    fake.override('activeTabs', async () => fake.state.tabs.map((t) => (t.key === sessionId && question !== null ? { ...t, question } : t)))
    return (q) => { question = q; fake.emit('activeTabsChanged') }
  }

  it('shows in the chat with its tabs and options while the terminal shows it, and goes when it does', async () => {
    const show = await openRunning()
    show(ON_SCREEN)
    await expect.element(page.getByTestId('chat-terminal-question')).toBeVisible()
    const card = (): string => document.querySelector('[data-testid="chat-terminal-question"]')?.textContent ?? ''
    expect(card()).toContain('Which colour should the button be?')
    expect(card()).toContain('1. Red')
    expect(card()).toContain('A calm colour.')
    expect(page.getByTestId('chat-terminal-question-tabs').element().textContent).toBe('ColourPlacement')
    show(null)
    await expect.poll(() => document.querySelector('[data-testid="chat-terminal-question"]')).toBeNull()
  })

  it('a permission box on the terminal shows too, with what the tool will do and its words-only options', async () => {
    const show = await openRunning()
    show({
      tabs: [], question: 'Do you want to proceed?', context: ['Entering', 'worktree(/w/3311-patch-sharp)'],
      options: [{ key: '1', label: 'Yes', description: '' }, { key: '2', label: 'No', description: '' }],
    })
    await expect.element(page.getByTestId('chat-terminal-question')).toBeVisible()
    expect(page.getByTestId('chat-terminal-question-context').element().textContent).toBe('Entering\nworktree(/w/3311-patch-sharp)')
    expect(document.querySelector('[data-testid="chat-terminal-question"]')?.textContent).toContain('2. No')
    expect(document.querySelector('[data-testid="chat-terminal-question-tabs"]')).toBeNull()
  })

  it('"Answer in the terminal" shows the terminal', async () => {
    const show = await openRunning()
    show(ON_SCREEN)
    await userEvent.click(page.getByTestId('chat-terminal-question-open'))
    await expect.element(page.getByTestId('transcript')).not.toBeVisible()
  })
})
