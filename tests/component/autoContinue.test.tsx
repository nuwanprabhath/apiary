import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asSessionId } from '@shared/domain/ids'
import type { ScheduledMessage } from '@shared/domain/schedule'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'

const MINUTE = 60_000
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const autoRow = (): HTMLElement | null => document.querySelector('[data-testid="composer-setting-option"][data-setting="autoContinue"]')
const footer = (): string => q('composer-command-footer')?.querySelector('.chat-command-footer-text')?.textContent ?? ''

const pending = (inMinutes: number): ScheduledMessage => ({
  id: ID, sessionId: asSessionId(STD.csv.id), text: 'continue', at: Date.now() + inMinutes * MINUTE, createdAt: Date.now(), auto: true,
})

async function openChat(): Promise<void> {
  await userEvent.click(sidebarSession(STD.csv.title))
  await until(() => q('composer') !== null)
}

async function hoverAutoRow(): Promise<void> {
  await userEvent.click(page.getByTestId('composer-commands'))
  await until(() => autoRow() !== null)
  const row = autoRow()
  if (row !== null) await userEvent.hover(row)
}

describe('auto continue in a chat', () => {
  it('the menu row follows the global setting, then this chat\'s own choice, and "Use default" drops it', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true, autoContinue: true } })
    await openChat()
    await hoverAutoRow()
    expect(autoRow()?.getAttribute('aria-checked')).toBe('true')
    expect(footer()).toBe('Auto continue: On — all chats (Settings)')
    expect(q('composer-setting-reset')).toBeNull()

    const row = autoRow()
    if (row !== null) await userEvent.click(row)
    await until(() => autoRow()?.getAttribute('aria-checked') === 'false')
    expect(footer()).toBe('Auto continue: Off — this chat only')
    expect(fake.state.library.state.chatSettings[STD.csv.id]).toEqual({ autoContinue: false })

    await userEvent.click(page.getByTestId('composer-setting-reset'))
    await until(() => autoRow()?.getAttribute('aria-checked') === 'true')
    expect(fake.state.library.state.chatSettings[STD.csv.id]).toEqual({})
    expect(footer()).toBe('Auto continue: On — all chats (Settings)')
  })

  it('shows the pill only when this chat alone has it on, and the pill opens the menu on its row', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: false }, library: { chatSettings: { [STD.csv.id]: { autoContinue: true } } } })
    await openChat()
    await until(() => q('auto-continue-pill') !== null)
    await userEvent.click(page.getByTestId('auto-continue-pill'))
    await until(() => q('composer-command-menu') !== null)
    await until(() => footer().startsWith('Auto continue'))
    expect(footer()).toBe('Auto continue: On — this chat only')
    expect(autoRow()?.getAttribute('aria-selected')).toBe('true')
    expect(q('composer-setting-reset')).not.toBeNull()
  })

  it('no pill when the global setting is on', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: true }, library: { chatSettings: { [STD.csv.id]: { autoContinue: true } } } })
    await openChat()
    expect(q('auto-continue-pill')).toBeNull()
  })

  it('a continuation held back by a question in the terminal says so, not a time that has passed', async () => {
    await renderApp({ settings: { transcriptChat: true }, schedules: { messages: [{ ...pending(-5), waitingFor: 'answer' }] } })
    await openChat()
    await until(() => q('auto-continue-pending') !== null)
    expect(q('auto-continue-pending')?.textContent).toContain('Limit reset — waits for an answer in the terminal, then continues')
  })

  it('a waiting continuation shows its line in place of the pill, apart from typed schedules, and Cancel removes it', async () => {
    const { fake } = await renderApp({
      settings: { transcriptChat: true }, library: { chatSettings: { [STD.csv.id]: { autoContinue: true } } }, schedules: { messages: [pending(40)] },
    })
    await openChat()
    await until(() => q('auto-continue-pending') !== null)
    expect(q('auto-continue-pending')?.textContent).toMatch(/^Limit reached — continues at .+Cancel$/)
    expect(q('auto-continue-pill')).toBeNull()
    expect(q('schedule-chip')).toBeNull()
    await userEvent.click(page.getByTestId('auto-continue-cancel'))
    await until(() => q('auto-continue-pending') === null)
    expect(fake.callsTo('scheduleCancel')).toEqual([[ID]])
  })
})
