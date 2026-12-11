import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { mouse, sidebarSession, until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { MAINTAINER_PLAYBOOKS, PARATOO, READY, REVIEW, WATCH } from './playbookFixtures'
import { must } from './must'

/** Settings → Playbooks' order: by drag and by Alt+arrow, saved, and the order the chip lists them in. */
const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const cards = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-testid^="playbook-card-"]')].map((c) => c.dataset.testid?.slice('playbook-card-'.length) ?? '')

async function openPlaybooks(): Promise<FakeApiary> {
  const { fake } = await renderApp({ playbooks: MAINTAINER_PLAYBOOKS.map((p) => ({ ...p, enabled: true })) })
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-playbooks'))
  await until(() => cards().length === 3)
  return fake
}

describe('Settings → Playbooks → order', () => {
  it('dragging a card by its handle onto the top half of the first puts it first, saved', async () => {
    const fake = await openPlaybooks()
    expect(cards()).toEqual([READY.id, REVIEW.id, WATCH.id])
    const from = must(el(`playbook-move-${WATCH.id}`)).getBoundingClientRect()
    const to = must(el(`playbook-card-${READY.id}`)).getBoundingClientRect()
    await mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await mouse.down()
    await mouse.move(to.x + to.width / 2, to.y + 6, 8)
    await mouse.up()
    await until(() => cards()[0] === WATCH.id)
    expect(cards()).toEqual([WATCH.id, READY.id, REVIEW.id])
    expect(fake.state.playbooks.map((p) => p.id)).toEqual([WATCH.id, READY.id, REVIEW.id])
    expect(fake.callsTo('playbooksReorder')).toEqual([[[WATCH.id, READY.id, REVIEW.id]]])
  })

  it('Alt+ArrowDown and Alt+ArrowUp move the focused card, which keeps focus', async () => {
    const fake = await openPlaybooks()
    must(el(`playbook-move-${READY.id}`)).focus()
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await until(() => cards()[1] === READY.id)
    expect(fake.state.playbooks.map((p) => p.id)).toEqual([REVIEW.id, READY.id, WATCH.id])
    await until(() => document.activeElement === el(`playbook-move-${READY.id}`))
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await until(() => cards()[2] === READY.id)
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await until(() => cards()[1] === READY.id)
    expect(fake.state.playbooks.map((p) => p.id)).toEqual([REVIEW.id, READY.id, WATCH.id])
  })

  it('the chip lists them, and offers them to start, in the saved order', async () => {
    const session = 'bbbbbbbb-3333-4333-8333-bbbbbbbbbbbb'
    const { fake } = await renderApp({
      settings: { transcriptChat: true },
      playbooks: MAINTAINER_PLAYBOOKS.map((p) => ({ ...p, enabled: true })),
      sessions: [{ sessionId: session, title: 'Field app export', projectPath: '/fixture/work-a', gitBranch: 'main', messages: [] }],
    }, (f) => { f.state.playbookSessions.set(session, { project: PARATOO, launchedWith: true }) })
    await fake.playbooksReorder([WATCH.id, REVIEW.id, READY.id])
    await userEvent.click(sidebarSession('Field app export'))
    await userEvent.click(page.getByTestId('playbooks-chip'))
    await expect.element(page.getByTestId('playbooks-menu')).toBeVisible()
    const names = (): string[] => [...document.querySelectorAll('.playbooks-menu-name')].map((n) => n.textContent ?? '')
    await expect.poll(names).toEqual([WATCH.name, REVIEW.name, READY.name])
    await userEvent.click(page.getByTestId('playbooks-start'))
    const offered = [...document.querySelectorAll('[data-testid="playbooks-start-menu"] .chat-menu-option-text')].map((n) => n.textContent)
    expect(offered).toEqual([WATCH.name, REVIEW.name, READY.name])
  })
})
