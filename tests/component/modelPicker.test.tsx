/** The model menu for an agent that names its own models and efforts: long lists, long ids, the keyboard. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ChatModelInfo } from '@shared/domain/chat'
import { AGENT_TITLE, chatBesideItsTerminal, openAgentChat } from './agentWorld'
import { until } from './helpers'

const EFFORTS = [{ id: 'low', label: 'Low' }, { id: 'ultra', label: 'Ultra' }]
const vendorModels = (count: number): ChatModelInfo[] => Array.from({ length: count }, (_, i) => ({
  value: `vendor/model-${String(i)}`, displayName: `Model ${String(i)}`, description: '', efforts: EFFORTS,
}))
const options = (): string[] => [...document.querySelectorAll('[data-testid="composer-model-option"]')].map((o) => o.getAttribute('data-value') ?? '')
const focused = (): string | null => document.activeElement?.getAttribute('data-testid') ?? null
const pill = (): HTMLElement => page.getByTestId('composer-model-pill').element() as HTMLElement

async function openMenu(count: number): Promise<Awaited<ReturnType<typeof openAgentChat>>> {
  const world = await openAgentChat()
  world.play({ status: 'idle', model: 'vendor/model-7', effort: 'ultra', models: vendorModels(count) })
  await until(() => pill().textContent.includes('Ultra'))
  await userEvent.click(page.getByTestId('composer-model-pill'))
  return world
}

describe('the model menu', () => {
  it('has a filter box from thirteen models on, which has the focus and finds one by its vendor\'s id', async () => {
    const { fake } = await openMenu(13)
    expect(focused()).toBe('composer-model-filter')
    await userEvent.keyboard('VENDOR 12')
    await until(() => options().length === 1)
    expect(options()).toEqual(['vendor/model-12'])
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('chatSetModel').length === 1)
    expect(fake.callsTo('chatSetModel')[0]?.[1]).toBe('vendor/model-12')
    await expect.element(page.getByTestId('composer-model-menu')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(pill())
  })

  it('goes from the filter box into the models and the efforts by arrow keys, and Escape gives the focus back', async () => {
    const { fake } = await openMenu(13)
    await userEvent.keyboard('model-3{ArrowDown}')
    expect(document.activeElement?.getAttribute('data-value')).toBe('vendor/model-3')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(focused()).toBe('composer-effort-ultra')
    await userEvent.keyboard('{ArrowUp}{Enter}')
    await until(() => fake.callsTo('chatSetEffort').length === 1)
    expect(fake.callsTo('chatSetEffort')[0]?.[1]).toBe('low')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('composer-model-menu')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(pill())
  })

  it('shows a short list as it is, and says when nothing matches in a long one', async () => {
    const { play } = await openMenu(12)
    expect(focused()).toBe('composer-model-option')
    expect(document.querySelector('[data-testid="composer-model-filter"]')).toBeNull()
    await userEvent.keyboard('{Escape}')
    play({ models: vendorModels(13) })
    await userEvent.click(page.getByTestId('composer-model-pill'))
    await userEvent.fill(page.getByTestId('composer-model-filter'), 'nothing like it')
    await expect.element(page.getByTestId('composer-model-none')).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByTestId('composer-model-none')).toBeVisible()
  })

  it('opens with the running model in view, however long the list', async () => {
    const { play } = await openMenu(40)
    await userEvent.keyboard('{Escape}')
    play({ model: 'vendor/model-39' })
    await userEvent.click(page.getByTestId('composer-model-pill'))
    const running = page.getByTestId('composer-model-option').nth(39).element().getBoundingClientRect()
    const list = document.querySelector('.chat-model-list')!.getBoundingClientRect()
    expect(running.top).toBeGreaterThanOrEqual(list.top - 1)
    expect(running.bottom).toBeLessThanOrEqual(list.bottom + 1)
  })

  it('shows an effort nothing names by its own id, and two models of one name with their ids', async () => {
    const { play } = await openAgentChat()
    const twins = ['a/large', 'b/large'].map((value) => ({ value, displayName: 'Large', description: '', efforts: EFFORTS }))
    play({ status: 'idle', model: 'b/large', effort: 'mine_2', models: twins })
    await until(() => pill().textContent === 'Largemine_2')
    await userEvent.click(page.getByTestId('composer-model-pill'))
    expect(page.getByTestId('composer-model-menu').element().textContent).toContain('Largea/largeLargeb/large')
  })
})

describe('a chat that takes a session over from its terminal', () => {
  it('leaves out a model and an effort the agent would refuse, so the message is still sent', async () => {
    const { fake } = await openAgentChat({
      arrange: (f) => {
        const session = f.state.sessions.find((s) => s.title === AGENT_TITLE)!
        session.messages = [...session.messages ?? [], {
          uuid: 'r1', role: 'assistant', timestampMs: Date.now(), isSidechain: false, blocks: [{ type: 'text', text: 'Done.' }], model: 'odd model/1', effort: 'odd',
        }]
      },
    })
    await chatBesideItsTerminal()
    expect(pill().textContent).toBe('Default model')
    await userEvent.fill(page.getByTestId('composer-input'), 'carry on')
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('chatSend').length === 1)
    expect(fake.callsTo('chatStart')[0]?.[1]).toEqual({ takeOver: true })
  })
})
