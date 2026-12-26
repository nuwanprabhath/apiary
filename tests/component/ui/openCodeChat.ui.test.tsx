import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ChatPermissionRequest } from '@shared/domain/chat'
import { openCodePermission } from '../../../src/main/providers/opencode/permission'
import { OPENCODE_SIGNED_OUT_TEXT } from '../../../src/main/providers/opencode/turnEnd'
import { openAgentChat } from '../agentWorld'
import { until } from '../helpers'
import { arrangeProviders } from '../providersKit'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

const shown = (testId: string): Promise<void> => expect.element(page.getByTestId(testId)).toBeVisible()

/** The card main makes of what OpenCode asks. */
function asked(toolCall: Record<string, unknown>): ChatPermissionRequest {
  const ask = openCodePermission({
    toolCall,
    options: [
      { optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
      { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
    ],
  })
  if (ask.kind !== 'permission') throw new Error('OpenCode\'s question makes no card')
  return { requestId: 'r1', ...ask.request }
}

describe('UI: OpenCode', () => {
  it('a folder\'s start menu', async () => {
    await renderApp({}, (fake) => { arrangeProviders(fake, { opencode: { enabled: true, readiness: 'ready', version: '2.6.7' } }) })
    await until(() => document.querySelector('.provider-badge') !== null)
    await reviewUi('opencode start menu', {
      open: async () => {
        await userEvent.click(page.getByTestId('new-session-button').first())
        await shown('new-in-folder-menu')
        await expect.element(page.getByTestId('context-menu-new-session-opencode')).toBeEnabled()
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
  })

  it('a card says that "always" is for the project, and that rejecting stops the turn', async () => {
    const { play } = await openAgentChat({ provider: 'opencode' })
    play({
      status: 'busy', turnStartedAt: Date.now(),
      permissions: [asked({ toolCallId: 'c1', name: 'shell', title: 'pnpm install', kind: 'execute', rawInput: { command: 'pnpm install', description: 'Install the packages' } })],
    })
    await shown('chat-permission')
    await reviewUi('opencode permission', {})
  })

  it('a wait for another try, and a turn that ends for want of a sign-in', async () => {
    const { play } = await openAgentChat({ provider: 'opencode' })
    play({ status: 'busy', turnStartedAt: Date.now() - 45_000, retry: { nextAtMs: Date.now() + 90_000, reason: 'Overloaded' } })
    await expect.poll(() => page.getByTestId('chat-working').element().textContent).toContain('Trying again in')
    await reviewUi('opencode retrying', {})
    play({ status: 'idle', retry: null, ended: { reason: 'failed', error: OPENCODE_SIGNED_OUT_TEXT, resetsAtMs: null } })
    await shown('chat-turn-ending')
    await reviewUi('opencode model without a sign-in', {})
  })
})
