/** The app with an agent switched on (Antigravity unless said) and one session of it open as a chat, its side played by the test. */
import { expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { ProviderReadiness } from '@shared/domain/provider'
import type { AppSettingsPayload } from '@shared/domain/settings'
import type { FakeApiary } from './fakeApiary'
import { arrangeProviders } from './providersKit'
import { sidebarSession } from './helpers'
import { renderApp } from './renderApp'

export const AGENT_TITLE = 'Fix CSV export bug'

export interface AgentChat {
  fake: FakeApiary
  sessionId: SessionId
  play: (patch: Partial<ChatState>) => void
}

export async function openAgentChat(options: {
  provider?: ProviderId
  antigravity?: ProviderReadiness
  settings?: Partial<AppSettingsPayload>
  arrange?: (fake: FakeApiary) => void
} = {}): Promise<AgentChat> {
  const { provider = 'antigravity', antigravity = 'ready' } = options
  const { fake } = await renderApp({ settings: { transcriptChat: true, ...options.settings } }, (f) => {
    arrangeProviders(f, { [provider]: { enabled: true, readiness: 'ready' }, antigravity: { enabled: antigravity !== 'off', readiness: antigravity } })
    const session = f.state.sessions.find((s) => s.title === AGENT_TITLE)
    if (session !== undefined) session.provider = provider
    options.arrange?.(f)
  })
  await userEvent.click(sidebarSession(AGENT_TITLE))
  await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
  // Left on the row, the pointer opens its hover card over the chat.
  await userEvent.hover(page.getByTestId('chat-timeline'))
  const sessionId = asSessionId(fake.state.sessions.find((s) => s.title === AGENT_TITLE)?.sessionId ?? '')
  const play = (patch: Partial<ChatState>): void => {
    const base = fake.state.chats.get(sessionId) ?? { ...emptyChatState(sessionId, provider), status: 'idle' as const }
    const next = { ...base, ...patch }
    fake.state.chats.set(sessionId, next)
    fake.emit('chatChanged', { kind: 'full', state: next })
  }
  return { fake, sessionId, play }
}

/** Starts the open session's terminal, then goes back to its chat with the terminal still running. */
export async function chatBesideItsTerminal(): Promise<void> {
  await userEvent.click(page.getByTestId('resume-button'))
  await expect.element(page.getByTestId('view-terminal')).toHaveAttribute('data-active', 'true')
  await userEvent.click(page.getByTestId('view-transcript'))
  await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
}
