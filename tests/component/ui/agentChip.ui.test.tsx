import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { chatBesideItsTerminal, openAgentChat } from '../agentWorld'
import { reviewUi } from './review'

const openMenu = async (): Promise<void> => {
  if (document.querySelector('[data-testid="composer-agent-menu"]') === null) await userEvent.click(page.getByTestId('composer-agent'))
  await expect.element(page.getByTestId('composer-agent-menu')).toBeVisible()
}

describe('UI: the agent chip', () => {
  it('beside the model button, with another agent ready', async () => {
    const { play } = await openAgentChat({ provider: 'claude' })
    play({ status: 'idle' })
    await expect.element(page.getByTestId('composer-agent')).toBeVisible()
    await reviewUi('agent chip', {})
    await reviewUi('agent menu', { open: openMenu, close: () => userEvent.keyboard('{Escape}') })
  })

  it('a signed-out agent in the menu, from an Antigravity chat', async () => {
    const { play } = await openAgentChat({ provider: 'claude', antigravity: 'signed-out' })
    play({ status: 'idle' })
    await reviewUi('agent menu signed out', { open: openMenu, close: () => userEvent.keyboard('{Escape}') })
  })
})

describe('UI: an agent that is too old', () => {
  it('cannot be picked, and says what to do', async () => {
    const { play } = await openAgentChat({ provider: 'claude', antigravity: 'too-old' })
    play({ status: 'idle' })
    await reviewUi('agent menu too old', { open: openMenu, close: () => userEvent.keyboard('{Escape}') })
  })
})

describe('UI: the chat of a session that runs in its Antigravity terminal', () => {
  it('says where the text is', async () => {
    await openAgentChat()
    await chatBesideItsTerminal()
    await expect.element(page.getByTestId('transcript-in-terminal')).toBeVisible()
    await reviewUi('chat of an agent terminal', {})
  })
})

describe('UI: continuing from a tab', () => {
  it('the tab menu, the other agent signed out', async () => {
    const { play } = await openAgentChat({ provider: 'claude', antigravity: 'signed-out' })
    play({ status: 'idle' })
    await reviewUi('tab menu agent signed out', {
      open: async () => {
        await userEvent.click(page.getByTestId('session-tab'), { button: 'right' })
        await expect.element(page.getByTestId('context-menu-switch-antigravity')).toBeVisible()
      },
      close: () => userEvent.keyboard('{Escape}'),
    })
  })
})
