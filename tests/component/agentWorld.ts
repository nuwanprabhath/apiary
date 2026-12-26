/** The app with Antigravity switched on and one session of it open as a chat, its side played by the test. */
import { expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { ProviderReadiness, ProvidersState } from '@shared/domain/provider'
import type { AppSettingsPayload } from '@shared/domain/settings'
import type { FakeApiary } from './fakeApiary'
import { FAKE_PROVIDERS } from './fake/providers'
import { sidebarSession } from './helpers'
import { renderApp } from './renderApp'

export const AGENT_TITLE = 'Fix CSV export bug'

export function providersWith(antigravity: ProviderReadiness): ProvidersState {
  return {
    ...FAKE_PROVIDERS,
    providers: FAKE_PROVIDERS.providers.map((p) => (p.id === 'antigravity' ? { ...p, enabled: antigravity !== 'off', readiness: antigravity } : p)),
  }
}

export interface AgentChat {
  fake: FakeApiary
  sessionId: SessionId
  play: (patch: Partial<ChatState>) => void
}

export async function openAgentChat(options: {
  provider?: 'claude' | 'antigravity'
  antigravity?: ProviderReadiness
  settings?: Partial<AppSettingsPayload>
  arrange?: (fake: FakeApiary) => void
} = {}): Promise<AgentChat> {
  const { provider = 'antigravity', antigravity = 'ready' } = options
  const { fake } = await renderApp({ settings: { transcriptChat: true, ...options.settings } }, (f) => {
    f.override('providersState', async () => providersWith(antigravity))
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
