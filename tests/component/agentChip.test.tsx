import { afterEach, describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { JSX } from 'react'
import { closeProviderSwitch, useProviderSwitchRequest } from '../../src/renderer/state/providerSwitchStore'
import { chatBesideItsTerminal, openAgentChat } from './agentWorld'
import { mountUi } from './mountUi'

/** What the switch popup would read: the request as it stands. */
function Asked(): JSX.Element {
  return <output data-testid="asked">{JSON.stringify(useProviderSwitchRequest())}</output>
}

afterEach(closeProviderSwitch)

describe('the agent chip', () => {
  it('absent with one provider', async () => {
    const { play } = await openAgentChat({ provider: 'claude', antigravity: 'off' })
    play({ status: 'idle' })
    await expect.element(page.getByTestId('composer-model-pill')).toBeVisible()
    expect(document.querySelector('[data-testid="composer-agent"]')).toBeNull()
  })

  it('picking another agent asks for a switch', async () => {
    const { sessionId, play } = await openAgentChat({ provider: 'claude' })
    play({ status: 'idle' })
    await expect.element(page.getByTestId('composer-agent')).toBeVisible()
    expect(page.getByTestId('composer-agent').element().textContent).toContain('Claude')
    const chip = page.getByTestId('composer-agent').element()
    const model = page.getByTestId('composer-model-pill').element()
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(model.getBoundingClientRect().left)
    await userEvent.click(page.getByTestId('composer-agent'))
    await userEvent.click(page.getByTestId('composer-agent-antigravity'))
    await mountUi(<Asked />)
    await expect.element(page.getByTestId('asked')).toHaveTextContent(JSON.stringify({ sessionId, to: 'antigravity' }))
  })

  it('a signed-out agent can be picked, and says it will ask to sign in', async () => {
    const { sessionId, play } = await openAgentChat({ provider: 'claude', antigravity: 'signed-out' })
    play({ status: 'idle' })
    await userEvent.click(page.getByTestId('composer-agent'))
    const option = page.getByTestId('composer-agent-antigravity')
    await expect.element(option).toMatchTextContent('Signed out: agy will ask you to sign in')
    await userEvent.click(option)
    await mountUi(<Asked />)
    await expect.element(page.getByTestId('asked')).toHaveTextContent(JSON.stringify({ sessionId, to: 'antigravity' }))
  })

  it('an agent whose program is too old cannot be picked, and says why', async () => {
    const { play } = await openAgentChat({ provider: 'claude', antigravity: 'too-old' })
    play({ status: 'idle' })
    await userEvent.click(page.getByTestId('composer-agent'))
    const option = page.getByTestId('composer-agent-antigravity')
    await expect.element(option).toBeDisabled()
    await expect.element(option).toMatchTextContent('Too old: update it')
  })

  it('a signed-out agent can be picked from the tab menu', async () => {
    const { play } = await openAgentChat({ provider: 'claude', antigravity: 'signed-out' })
    play({ status: 'idle' })
    await userEvent.click(page.getByTestId('session-tab'), { button: 'right' })
    const item = page.getByTestId('context-menu-switch-antigravity')
    await expect.element(item).toBeEnabled()
    await expect.element(item).toMatchTextContent('Signed out: agy will ask you to sign in')
  })
})

describe('the chat of a session that runs in its terminal', () => {
  it('says where the text typed in an Antigravity terminal is', async () => {
    await openAgentChat()
    expect(document.querySelector('[data-testid="transcript-in-terminal"]')).toBeNull()
    await chatBesideItsTerminal()
    await expect.element(page.getByTestId('transcript-in-terminal')).toBeVisible()
    await expect.element(page.getByTestId('transcript-in-terminal')).toHaveTextContent('What is said in the Antigravity terminal shows here after each answer.')
  })

  it('says it instead of "no messages" when there are none yet', async () => {
    await openAgentChat({ arrange: (f) => { f.override('transcript', async () => ({ messages: [], earlierCursor: null, skippedLines: 0 })) } })
    await chatBesideItsTerminal()
    await expect.element(page.getByTestId('transcript-in-terminal')).toBeVisible()
    expect(document.querySelector('[data-testid="transcript-empty"]')).toBeNull()
  })

  it('says nothing for Claude, whose terminal text is followed', async () => {
    await openAgentChat({ provider: 'claude' })
    await chatBesideItsTerminal()
    expect(document.querySelector('[data-testid="transcript-in-terminal"]')).toBeNull()
  })
})
