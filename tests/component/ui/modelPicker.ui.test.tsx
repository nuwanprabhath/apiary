import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { openAgentChat } from '../agentWorld'
import { sidebarSession, until } from '../helpers'
import { CLAUDE_EFFORTS, emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { reviewUi } from './review'

/** The model menu of a chat running a 1M-context model: the list and the effort row under it. */

describe('UI: the model picker', () => {
  it('open menu with the effort row', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    const session = fake.state.sessions.find((s) => s.title === 'Fix CSV export bug')!
    const next = {
      ...emptyChatState(asSessionId(session.sessionId)),
      status: 'idle' as const,
      model: 'claude-opus-5-5[1m]',
      effort: 'medium' as const,
      models: [
        { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday work', efforts: CLAUDE_EFFORTS },
        { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: 'For complex work', efforts: CLAUDE_EFFORTS },
        { value: 'haiku', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', description: 'Fastest', efforts: [] },
      ],
    }
    fake.state.chats.set(session.sessionId, next)
    fake.emit('chatChanged', { kind: 'full', state: next })
    await until(() => document.querySelector('[data-testid="composer-model-pill"]')?.textContent?.includes('Medium') === true)
    await reviewUi('model menu with effort', {
      open: async () => {
        if (document.querySelector('[data-testid="composer-model-menu"]') === null) {
          await userEvent.click(page.getByTestId('composer-model-pill'))
        }
        await expect.element(page.getByTestId('composer-effort')).toBeVisible()
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
  })

  it('forty models named by vendor, with a filter box, and nine efforts', async () => {
    const { play } = await openAgentChat()
    const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].map((id) => ({ id, label: id }))
    const models = Array.from({ length: 40 }, (_, i) => ({
      value: `vendor-${String(i % 5)}/large-model-${String(i)}-instruct`, displayName: i % 2 === 0 ? `Large Model ${String(i - i % 4)}` : `vendor-${String(i % 5)}/large-model-${String(i)}-instruct`,
      description: '', efforts,
    }))
    play({ status: 'idle', model: 'vendor-0/large-model-25-instruct', effort: 'persistent', models })
    await until(() => document.querySelector('[data-testid="composer-model-pill"]')?.textContent?.includes('persistent') === true)
    const open = async (): Promise<void> => {
      if (document.querySelector('[data-testid="composer-model-menu"]') === null) await userEvent.click(page.getByTestId('composer-model-pill'))
      await expect.element(page.getByTestId('composer-model-filter')).toBeVisible()
    }
    const close = (): Promise<void> => userEvent.keyboard('{Escape}')
    await reviewUi('model menu with forty models', { open, close })
    await reviewUi('model menu filtered to nothing', {
      open: async () => { await open(); await userEvent.fill(page.getByTestId('composer-model-filter'), 'no such model') }, close, widths: [900],
    })
  })

  it('a session running in its terminal: the model and effort it runs on', async () => {
    const { fake } = await renderApp({ settings: { transcriptChat: true } })
    await userEvent.click(sidebarSession('Fix CSV export bug'))
    await expect.element(page.getByTestId('chat-timeline')).toBeVisible()
    const session = fake.state.sessions.find((s) => s.title === 'Fix CSV export bug')!
    session.messages = [...(session.messages ?? []), {
      uuid: 'reply-opus', role: 'assistant', timestampMs: Date.now(), isSidechain: false,
      blocks: [{ type: 'text', text: 'Done.' }], model: 'claude-opus-5-5', effort: 'high',
    }]
    fake.emit('treeChanged')
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    await until(() => document.querySelector('[data-testid="composer-model-pill"]')?.textContent === 'Opus 5.5High')
    await reviewUi('model of a session in its terminal', {
      open: async () => {
        if (document.querySelector('[data-testid="composer-model-menu"]') === null) {
          await userEvent.click(page.getByTestId('composer-model-pill'))
        }
        await expect.element(page.getByTestId('composer-model-menu')).toBeVisible()
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
  })
})
