import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { TerminalQuestion } from '@shared/terminalQuestion'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { reviewUi } from './review'

/** A question Claude asks in a session running in its terminal, read in the chat; and a compaction summary, folded. */
const SESSION = '00000000-0000-4000-8000-0000000000e1'
const said = (uuid: string, role: 'user' | 'assistant', blocks: TranscriptMessage['blocks']): TranscriptMessage =>
  ({ uuid, role, timestampMs: Date.parse('2026-12-07T15:48:00'), isSidechain: false, blocks })

const QUESTION = '#2354: once an existing Vantage Point is picked, the zone fields will be disabled. Should the nested outlook-zone list\'s \'Add outlook zone\' button also be hidden?'
const INPUT = {
  questions: [
    { question: QUESTION, header: 'Zone buttons', multiSelect: false, options: [{ label: 'Fields only (Recommended)', description: 'Do what the ticket asks.' }, { label: 'Also hide Add zone', description: 'Wider blast radius.' }] },
    { question: 'Where should the cascade live?', header: 'Fix location', multiSelect: false, options: [{ label: 'FaunaGroundCountsSurvey (Recommended)', description: '' }, { label: 'Generic in helpers.js', description: '' }] },
  ],
}
const ON_SCREEN: TerminalQuestion = {
  tabs: [{ label: 'Zone buttons', done: false }, { label: 'Fix location', done: false }],
  question: QUESTION,
  options: [
    { key: '1', label: 'Fields only (Recommended)', description: 'Do what the ticket asks: disable the zone fields, re-enable on \'create new\'. Leave the list buttons alone; note the add-button gap in the MR.' },
    { key: '2', label: 'Also hide Add zone', description: 'Also pass the parent\'s disable state into NestedChildObservation\'s disable-buttons, hiding \'Add outlook zone\' for every child_observation field that is disabled.' },
  ],
}

async function open(messages: TranscriptMessage[]): Promise<Awaited<ReturnType<typeof renderApp>>['fake']> {
  const { fake } = await renderApp({
    settings: { transcriptChat: true },
    library: { hideToolCallIo: true },
    sessions: [{ sessionId: SESSION, title: 'Ticket #2354 implementation workflow', projectPath: '/fixture/repo-c', messages }],
  })
  await userEvent.click(page.getByTestId('sidebar').getByText('Ticket #2354 implementation workflow').last())
  return fake
}

const column = (): Element | null => document.querySelector('.session-column')

describe('UI asked question', () => {
  it('the terminal\'s question, read off its screen, over the message box', async () => {
    const fake = await open([said('u1', 'user', [{ type: 'text', text: 'Implement ticket #2354.' }]), said('a1', 'assistant', [{ type: 'thinking', text: 'Two decisions.' }])])
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    fake.override('activeTabs', async () => fake.state.tabs.map((t) => (t.key === SESSION ? { ...t, question: ON_SCREEN } : t)))
    fake.emit('activeTabsChanged')
    await until(() => document.querySelector('[data-testid="chat-terminal-question"]') !== null)
    await reviewUi('asked question in the terminal', { within: column })
  })

  it('a permission box on the terminal, read off its screen, over the message box', async () => {
    const fake = await open([said('u1', 'user', [{ type: 'text', text: 'Create a worktree and start on #3311.' }])])
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    const box: TerminalQuestion = {
      tabs: [], question: 'Do you want to proceed?',
      context: ['Entering', 'worktree(/home/me/projects/app.worktrees/3311-patch-sharp)', 'permission-root relocation to', '"/home/me/projects/app.worktrees/3311-patch-sharp" — a', 'model-supplied worktree outside .claude/worktrees/'],
      options: [{ key: '1', label: 'Yes', description: '' }, { key: '2', label: 'No', description: '' }],
    }
    fake.override('activeTabs', async () => fake.state.tabs.map((t) => (t.key === SESSION ? { ...t, question: box } : t)))
    fake.emit('activeTabsChanged')
    await until(() => document.querySelector('[data-testid="chat-terminal-question-context"]') !== null)
    await reviewUi('permission box in the terminal', { within: column })
  })

  it('answered, and a compaction summary folded above it', async () => {
    await open([
      said('s1', 'user', [{ type: 'compact_summary', text: 'Summary:\n1. Primary Request and Intent\n- implement #2354' }]),
      said('a1', 'assistant', [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: INPUT }]),
      said('u2', 'user', [{ type: 'tool_result', toolUseId: 'toolu_q1', isError: false, content: `Your questions have been answered: "${QUESTION}"="Fields only (Recommended)", "Where should the cascade live?"="FaunaGroundCountsSurvey (Recommended)". You can now continue with these answers in mind.` }]),
    ])
    await until(() => document.querySelectorAll('[data-testid="chat-asked-answer"]').length === 2 && document.querySelector('[data-testid="compact-summary"]') !== null)
    await reviewUi('asked question answered', { within: column })
  })
})
