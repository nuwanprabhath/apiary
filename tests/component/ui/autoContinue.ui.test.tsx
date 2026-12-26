import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asSessionId } from '@shared/domain/ids'
import type { ScheduledMessage } from '@shared/domain/schedule'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { renderApp } from '../renderApp'
import { sidebarSession, until } from '../helpers'
import { reviewUi } from './review'

const MINUTE = 60_000
const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const autoRow = (): HTMLElement | null => document.querySelector('[data-testid="composer-setting-option"][data-setting="autoContinue"]')
const own = (value: boolean): { chatSettings: Record<string, Record<string, boolean>> } => ({ chatSettings: { [STD.csv.id]: { autoContinue: value } } })

const pending: ScheduledMessage = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', sessionId: asSessionId(STD.csv.id), text: 'continue', at: Date.now() + 75 * MINUTE, createdAt: Date.now(), auto: true,
}

async function openChat(): Promise<void> {
  await userEvent.click(sidebarSession(STD.csv.title))
  await until(() => q('composer') !== null)
}

/** The "/" menu open with the auto continue row active, so its footer shows. */
const menuOnAutoRow = {
  open: async () => {
    await userEvent.click(page.getByTestId('composer-commands'))
    await until(() => autoRow() !== null)
    const row = autoRow()
    if (row !== null) await userEvent.hover(row)
    await until(() => q('composer-command-footer')?.textContent?.startsWith('Auto continue') === true)
  },
  close: async () => { await userEvent.keyboard('{Escape}') },
}

describe('UI: auto continue', () => {
  it('the menu row: on for all chats', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: true } })
    await openChat()
    await reviewUi('auto continue menu on all chats', menuOnAutoRow)
  })

  it('the menu row: off for all chats', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: false } })
    await openChat()
    await reviewUi('auto continue menu off all chats', menuOnAutoRow)
  })

  it('the menu row: on for one agent\'s chats', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: false, providerOptions: { claude: { autoContinue: true } } } })
    await openChat()
    await reviewUi('auto continue menu on one agent', menuOnAutoRow)
  })

  it('the menu row: on for this chat only, with Use default, and the pill', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: false }, library: own(true) })
    await openChat()
    await until(() => q('auto-continue-pill') !== null)
    await reviewUi('auto continue pill')
    await reviewUi('auto continue menu on this chat', menuOnAutoRow)
  })

  it('held back by a question in the terminal', async () => {
    await renderApp({ settings: { transcriptChat: true }, schedules: { messages: [{ ...pending, at: Date.now() - 5 * MINUTE, waitingFor: 'answer' }] } })
    await openChat()
    await until(() => q('auto-continue-pending') !== null)
    await reviewUi('auto continue waiting for an answer')
  })

  it('the menu row: off for this chat only', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: true }, library: own(false) })
    await openChat()
    await reviewUi('auto continue menu off this chat', menuOnAutoRow)
  })

  it('a continuation waiting after a limit', async () => {
    await renderApp({ settings: { transcriptChat: true, autoContinue: false }, library: own(true), schedules: { messages: [pending] } })
    await openChat()
    await until(() => q('auto-continue-pending') !== null)
    await reviewUi('auto continue pending')
  })
})
