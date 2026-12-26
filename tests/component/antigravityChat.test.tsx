import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ASK_USER_QUESTION } from '@shared/askQuestion'
import type { ChatPermissionRequest } from '@shared/domain/chat'
import { HANDOVER_CLOSING_LINE } from '@shared/domain/provider'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { conversationGoneText } from '@shared/providers'
import { formatMessageTime } from '@shared/time'
import { AGENT_TITLE, chatBesideItsTerminal, openAgentChat } from './agentWorld'
import type { FakeApiary } from './fakeApiary'
import { agyWithout, arrangeProviders } from './providersKit'
import { until } from './helpers'

const said = (uuid: string, role: 'user' | 'assistant', blocks: TranscriptMessage['blocks']): TranscriptMessage =>
  ({ uuid, role, timestampMs: Date.now(), isSidechain: false, blocks })

const gone = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) === null

/** Waits until the element's text holds `part`: `toHaveTextContent` wants the whole of it. */
const says = (testId: string, part: string): Promise<void> =>
  expect.poll(() => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '').toContain(part)

describe('an Antigravity chat', () => {
  it('hides what Antigravity lacks', async () => {
    const { play } = await openAgentChat()
    play({
      status: 'busy', turnStartedAt: Date.now(), queued: [{ id: 'q1', text: 'also this', sentAt: Date.now() }],
      commands: [{ name: 'compact', description: 'Shorten the conversation', argumentHint: '' }],
    })
    await expect.element(page.getByTestId('chat-queued')).toBeVisible()
    expect(gone('chat-queued-send-btn')).toBe(true)
    expect(gone('playbooks-chip')).toBe(true)
    await userEvent.click(page.getByTestId('composer-commands'))
    await says('composer-command-menu', '/compact')
    const menu = page.getByTestId('composer-command-menu').element().textContent
    for (const absent of ['/btw', '/mcp', '/login', 'Auto continue', 'Claude']) expect(menu).not.toContain(absent)
    expect(gone('chat-account-pill')).toBe(true)
    expect(menu).toContain('Start Antigravity again here')
  })

  it('offers agy’s own modes and models, and says its name', async () => {
    const { play } = await openAgentChat()
    play({ status: 'idle', model: 'gemini-pro', models: [{ value: 'gemini-pro', displayName: 'Gemini 3 Pro', description: '', efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] }] })
    await expect.element(page.getByTestId('composer-input')).toHaveAttribute('placeholder', expect.stringContaining('Message Antigravity'))
    await userEvent.click(page.getByTestId('composer-model-pill'))
    await says('composer-model-menu', 'Gemini 3 Pro')
    expect(page.getByTestId('composer-model-menu').element().textContent).not.toContain('Opus')
    await userEvent.click(page.getByTestId('composer-model-pill'))
    await userEvent.click(page.getByTestId('composer-mode'))
    const modes = page.getByTestId('composer-mode-menu').element().textContent
    expect(modes).toContain('Antigravity will ask for approval')
    expect(modes).not.toContain('Claude')
  })

  it('offers no model of Claude’s before agy has listed its own', async () => {
    await openAgentChat()
    await userEvent.click(page.getByTestId('composer-model-pill'))
    await expect.element(page.getByTestId('composer-model-menu')).toBeVisible()
    expect(page.getByTestId('composer-model-menu').element().textContent).not.toContain('Opus')
  })

  it('a denied command says why the turn stopped', async () => {
    const { play } = await openAgentChat()
    const ending = 'chat-turn-ending'
    play({ status: 'idle', ended: { reason: 'denied', error: null, resetsAtMs: null } })
    await says(ending, 'Antigravity stopped because you denied the command')
    play({ ended: { reason: 'quota', error: null, resetsAtMs: null } })
    await says(ending, 'The usage limit is reached')
    const lifts = Date.now() + 3 * 86_400_000
    play({ ended: { reason: 'quota', error: null, resetsAtMs: lifts } })
    await says(ending, `The usage limit is reached until ${formatMessageTime(lifts)}`)
    play({ ended: { reason: 'length', error: null, resetsAtMs: null } })
    await says(ending, 'The answer was cut off at its length limit')
    play({ ended: { reason: 'refused', error: null, resetsAtMs: null } })
    await says(ending, 'Antigravity refused to answer')
    play({ ended: { reason: 'interrupted', error: null, resetsAtMs: null } })
    await says(ending, 'You stopped Antigravity')
    play({ ended: { reason: 'failed', error: 'boom', resetsAtMs: null } })
    await says(ending, 'Antigravity could not finish: boom')
    play({ ended: { reason: 'done', error: null, resetsAtMs: null } })
    await expect.poll(() => gone('chat-turn-ending')).toBe(true)
  })

  it('a failed turn gives its reason once: in the agent’s own words when it said it, else under the turn', async () => {
    const { play } = await openAgentChat()
    const reason = 'agent executor error: transport error (HTTP 400)'
    const said = (uuid: string, role: 'user' | 'assistant', text: string) => ({ uuid, role, timestampMs: Date.now(), isSidechain: false, blocks: [{ type: 'text' as const, text }] })
    const times = (): number => (page.getByTestId('chat-timeline').element().textContent ?? '').split(reason).length - 1
    const failed = { reason: 'failed' as const, error: reason, resetsAtMs: null }
    play({ status: 'idle', live: [said('w1', 'assistant', `I will start.\n⚠ ${reason}`)], ended: failed })
    await says('chat-turn-ending', 'Antigravity could not finish')
    expect(times()).toBe(1)
    // An earlier turn's line is not this turn's reason.
    play({ live: [said('w1', 'assistant', `⚠ ${reason}`), said('u2', 'user', 'Try again'), said('w2', 'assistant', 'Trying')], ended: failed })
    await says('chat-turn-ending', `Antigravity could not finish: ${reason}`)
    expect(times()).toBe(2)
  })

  it('a silent agent shows the seconds and can be stopped', async () => {
    const { fake, sessionId, play } = await openAgentChat()
    play({ status: 'busy', turnStartedAt: Date.now() - 50_000, quietSince: Date.now() - 45_000 })
    const notice = page.getByTestId('chat-quiet')
    await expect.element(notice).toBeVisible()
    expect(notice.element().textContent).toMatch(/Antigravity has not answered for 4[5-9]s\. Google may be busy/)
    const before = notice.element().textContent
    await expect.poll(() => notice.element().textContent).not.toBe(before)
    await userEvent.click(page.getByTestId('chat-quiet-stop'))
    await until(() => fake.callsTo('chatInterrupt').length === 1)
    expect(fake.callsTo('chatInterrupt')).toEqual([[sessionId]])
    play({ quietSince: null })
    await expect.poll(() => gone('chat-quiet')).toBe(true)
  })

  it('an agent that will try again by itself says when, and why, where the working line is', async () => {
    const { play } = await openAgentChat()
    play({ status: 'busy', turnStartedAt: Date.now(), retry: { nextAtMs: Date.now() + 20_000, reason: 'Rate limit exceeded' } })
    await expect.poll(() => page.getByTestId('chat-working').element().textContent).toMatch(/Trying again in (20|1\d)s.*Rate limit exceeded/)
    play({ retry: { nextAtMs: Date.now() - 1000, reason: 'Rate limit exceeded' } })
    await says('chat-working', 'Trying again…')
    play({ retry: null })
    await expect.poll(() => page.getByTestId('chat-working').element().textContent).not.toContain('Trying again')
  })

  it('answers a question with own words', async () => {
    const { fake, sessionId, play } = await openAgentChat()
    play({
      status: 'busy', turnStartedAt: Date.now(),
      permissions: [{
        requestId: 'r1', toolName: ASK_USER_QUESTION, description: '', canAlwaysAllow: false,
        input: { questions: [{ question: 'Which database?', header: '', multiSelect: false, options: [{ label: 'SQLite', description: '' }, { label: 'Postgres', description: '' }] }] },
      }],
    })
    await expect.element(page.getByTestId('chat-question-card')).toHaveAttribute('aria-label', 'Antigravity has a question')
    expect(document.querySelector('.chat-question-header')).toBeNull()
    await userEvent.click(page.getByTestId('chat-question-option-2'))
    await userEvent.fill(page.getByRole('textbox', { name: 'Your answer: Which database?' }), 'DuckDB')
    await userEvent.click(page.getByTestId('chat-question-submit'))
    await until(() => fake.callsTo('chatRespond').length === 1)
    expect(fake.callsTo('chatRespond')).toEqual([[sessionId, 'r1', { behavior: 'allow', answers: { 'Which database?': 'DuckDB' } }]])
  })

  it('a permission with choices of the agent\'s own shows those, and what they cover', async () => {
    const { fake, sessionId, play } = await openAgentChat()
    const options = [
      { id: 'once', kind: 'allow-once', label: 'Allow once' }, { id: 'always', kind: 'allow-always', label: 'Always allow' },
      { id: 'odd', kind: 'unknown', label: 'Allow the rest' }, { id: 'reject', kind: 'reject-once', label: 'Reject' },
    ] as const
    const asked = (requestId: string, shown: ChatPermissionRequest['options']) => {
      play({ status: 'busy', permissions: [{ requestId, toolName: 'Bash', description: '', canAlwaysAllow: true, input: { command: 'ls' }, options: shown, terms: ['Always allow lasts for this project.'] }] })
    }
    const labels = () => page.getByTestId('chat-permission-option').elements().map((e) => e.textContent)
    asked('r1', options)
    await expect.poll(labels).toEqual(['Allow once', 'Always allow', 'Allow the rest', 'Reject'])
    expect([gone('chat-permission-allow'), gone('chat-permission-always'), gone('chat-permission-deny')]).toEqual([true, true, true])
    await expect.element(page.getByTestId('chat-permission-term')).toHaveTextContent('Always allow lasts for this project.')
    await says('chat-permission-unknown', 'Apiary does not know what “Allow the rest” allows.')
    await userEvent.click(page.getByRole('button', { name: 'Always allow' }))
    await until(() => fake.callsTo('chatRespond').length === 1)

    asked('r2', options)
    await userEvent.click(page.getByRole('button', { name: 'Reject' }))
    await userEvent.fill(page.getByTestId('chat-permission-reason'), 'use pnpm')
    await userEvent.click(page.getByRole('button', { name: 'Reject' }))
    await until(() => fake.callsTo('chatRespond').length === 2)

    // Nothing is in front where no choice is known to allow it once, and there is always a way to say no.
    asked('r3', [options[2]])
    await expect.poll(labels).toEqual(['Allow the rest'])
    expect(document.querySelector('.chat-permission .btn.primary')).toBeNull()
    expect(document.activeElement?.closest('.chat-permission') ?? null).toBeNull()
    await userEvent.click(page.getByTestId('chat-permission-deny'))
    await userEvent.click(page.getByTestId('chat-permission-deny-send'))
    await until(() => fake.callsTo('chatRespond').length === 3)
    expect(fake.callsTo('chatRespond')).toEqual([
      [sessionId, 'r1', { behavior: 'choose', optionId: 'always' }], [sessionId, 'r2', { behavior: 'choose', optionId: 'reject', message: 'use pnpm' }],
      [sessionId, 'r3', { behavior: 'deny', message: '' }],
    ])
  })

  it('a permission asked without a rule offers no "don’t ask again"', async () => {
    const { play } = await openAgentChat()
    play({ status: 'busy', permissions: [{ requestId: 'r2', toolName: 'Bash', description: '', canAlwaysAllow: false, input: { command: 'ls' } }] })
    await expect.element(page.getByTestId('chat-permission-allow')).toBeVisible()
    expect(gone('chat-permission-always')).toBe(true)
    await userEvent.click(page.getByTestId('chat-permission-deny'))
    await expect.element(page.getByTestId('chat-permission-reason')).toHaveAttribute('placeholder', 'Tell Antigravity what to do instead (optional)')
  })

  it('a note that agy lost messages stays in sight', async () => {
    const { play } = await openAgentChat()
    play({ status: 'idle', live: [said('n1', 'assistant', [{ type: 'recap', text: 'agy has no record of the last messages of this conversation.' }])] })
    await says('chat-note', 'agy has no record of the last messages')
    await expect.element(page.getByTestId('chat-note')).toBeVisible()
  })

  it('offers a new session for a conversation agy no longer has', async () => {
    const { fake, play } = await openAgentChat()
    play({ status: 'exited', error: conversationGoneText('antigravity'), errorCode: 'conversation-gone' })
    await says('chat-error', 'Antigravity stopped: agy no longer has this conversation')
    await userEvent.click(page.getByTestId('chat-continue-new'))
    await until(() => fake.callsTo('newSessionInProject').length === 1)
    expect(fake.callsTo('newSessionInProject')[0]?.[1]).toEqual({ provider: 'antigravity', surface: 'chat' })
  })

  it('a program that is not there is offered its setting, and no new session', async () => {
    const { play } = await openAgentChat()
    play({ status: 'exited', error: 'zsh: command not found: agy', errorCode: 'program-not-found' })
    await says('chat-error', 'Antigravity was not found.')
    expect(page.getByTestId('chat-continue-new').query()).toBeNull()
    await userEvent.click(page.getByTestId('chat-set-up'))
    await expect.element(page.getByTestId('provider-block-antigravity')).toBeVisible()
  })

  it('an error without a code is words only, whatever they say', async () => {
    const { play } = await openAgentChat()
    play({ status: 'exited', error: conversationGoneText('antigravity') })
    await says('chat-error', 'Antigravity stopped: agy no longer has this conversation')
    expect(page.getByTestId('chat-continue-new').query()).toBeNull()
    expect(page.getByTestId('chat-set-up').query()).toBeNull()
  })

  it('folds the handover note until clicked', async () => {
    const { play } = await openAgentChat({
      arrange: (fake) => {
        const session = fake.state.sessions.find((s) => s.title === AGENT_TITLE)
        const from = fake.state.sessions.find((s) => s !== session)
        if (session !== undefined && from !== undefined) session.continuedFrom = from.sessionId
      },
    })
    // No timestamp: the fixture's file messages are later than the clock, and an older live one is dropped.
    const note = said('n2', 'user', [{ type: 'text', text: `Goal: ship the export.\n\n${HANDOVER_CLOSING_LINE}` }])
    play({ status: 'idle', live: [{ ...note, timestampMs: null }] })
    const toggle = page.getByTestId('handover-message-toggle')
    await says('handover-message-toggle', 'Handover from Claude')
    expect(document.body.textContent).not.toContain('ship the export')
    await userEvent.click(toggle)
    await expect.element(page.getByText('Goal: ship the export.')).toBeVisible()
  })

  it('says a scheduled message is sent only while Apiary is open', async () => {
    await openAgentChat()
    await userEvent.click(page.getByTestId('composer-commands'))
    await userEvent.click(page.getByText('Schedule a message…'))
    await expect.element(page.getByTestId('schedule-open-only')).toBeVisible()
    expect(page.getByTestId('schedule-open-only').element().textContent).toContain('Sends only while Apiary is open.')
  })
})

describe('a Claude chat', () => {
  it('schedules without that warning', async () => {
    await openAgentChat({ provider: 'claude' })
    await userEvent.click(page.getByTestId('composer-commands'))
    await userEvent.click(page.getByText('Schedule a message…'))
    await expect.element(page.getByTestId('schedule-source')).toBeVisible()
    expect(gone('schedule-open-only')).toBe(true)
  })
})

describe('an agent that cannot take a conversation from one surface to the other', () => {
  const stays = { arrange: (fake: FakeApiary): void => { arrangeProviders(fake, { antigravity: agyWithout({ changeSurface: false }) }) } }

  it('keeps Terminal off while the chat runs, and says why', async () => {
    const { play } = await openAgentChat(stays)
    await expect.element(page.getByTestId('resume-button')).toBeEnabled()
    play({ status: 'idle' })
    await expect.element(page.getByTestId('resume-button')).toBeDisabled()
    await expect.element(page.getByTestId('resume-button')).toHaveAttribute('title', 'Antigravity cannot take a conversation from a chat to its terminal')
  })

  it('types a message into the terminal the conversation runs in, idle as it is', async () => {
    const { fake, sessionId } = await openAgentChat(stays)
    await chatBesideItsTerminal()
    fake.state.terminalBusy.set(sessionId, { busy: false, backgroundTasks: 0 })
    await userEvent.fill(page.getByTestId('composer-input'), 'carry on')
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('sendPrompt').length === 1)
    expect(fake.callsTo('sendPrompt')[0]?.[1]).toBe('carry on')
    expect(fake.callsTo('chatStart')).toEqual([])
  })
})
