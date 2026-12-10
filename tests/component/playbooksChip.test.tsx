import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { sidebarSession, until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { MAINTAINER_PLAYBOOKS, PARATOO, REVIEW } from './playbookFixtures'

const TITLE = 'Field app export'
const SESSION = 'bbbbbbbb-3333-4333-8333-bbbbbbbbbbbb'

async function open(o: { project?: string | null; launchedWith?: boolean; chat?: boolean } = {}): Promise<FakeApiary> {
  const { fake } = await renderApp({
    settings: { transcriptChat: o.chat ?? true },
    playbooks: MAINTAINER_PLAYBOOKS,
    sessions: [{ sessionId: SESSION, title: TITLE, projectPath: '/fixture/work-a', gitBranch: 'main', messages: [] }],
  }, (f) => {
    if (o.project !== null) f.state.playbookSessions.set(SESSION, { project: o.project ?? PARATOO, launchedWith: o.launchedWith ?? false })
  })
  await userEvent.click(sidebarSession(TITLE))
  await expect.element(page.getByTestId('composer')).toBeVisible()
  return fake
}

const chipText = (): string => document.querySelector('[data-testid="playbooks-chip"]')?.textContent ?? ''

async function openMenu(): Promise<void> {
  await expect.element(page.getByTestId('playbooks-chip')).toBeVisible()
  await userEvent.click(page.getByTestId('playbooks-chip'))
  await expect.element(page.getByTestId('playbooks-menu')).toBeVisible()
}

describe('the playbooks chip', () => {
  it('is not there for a session outside a project with playbooks', async () => {
    await open({ project: null })
    await expect.element(page.getByTestId('composer-send')).toBeVisible()
    expect(document.querySelector('[data-testid="playbooks-chip"]')).toBeNull()
  })

  it('counts the project\'s enabled playbooks, and counts again when they change', async () => {
    const fake = await open()
    await expect.poll(chipText).toBe('Playbooks 2')
    fake.state.playbooks = MAINTAINER_PLAYBOOKS.map((p) => ({ ...p, enabled: true }))
    fake.emit('playbooksChanged')
    await expect.poll(chipText).toBe('Playbooks 3')
  })

  it('says playbooks apply after a restart once the session runs without them, and not with them', async () => {
    await open({ chat: false })
    await expect.poll(chipText).toBe('Playbooks 2')
    await userEvent.click(page.getByTestId('resume-button'))
    await expect.poll(chipText).toBe('Playbooks apply after a restart')
    await open({ chat: false, launchedWith: true })
    await userEvent.click(page.getByTestId('resume-button'))
    await until(() => document.querySelector('[data-testid="composer-hint"]')?.textContent === 'Goes to the running session')
    expect(chipText()).toBe('Playbooks 2')
  })

  it('lists the playbooks with their mode, marking the one this session followed last', async () => {
    const fake = await open()
    fake.state.playbookFollows.set(REVIEW.id, [{ sessionId: SESSION, at: new Date().toISOString() }])
    fake.emit('playbooksChanged')
    await openMenu()
    const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="playbooks-menu-row"]')]
    expect(rows.map((r) => r.textContent)).toEqual(['Ready for an MRFollow it and say so', 'Review my MRFollow it and say soFollowed last'])
    expect(rows.map((r) => r.dataset.last)).toEqual(['false', 'true'])
  })

  it('pauses playbooks in this session, and shows it checked', async () => {
    const fake = await open()
    await openMenu()
    await expect.element(page.getByTestId('playbooks-pause')).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(page.getByTestId('playbooks-pause'))
    await until(() => fake.callsTo('playbooksSetPaused').length === 1)
    expect(fake.callsTo('playbooksSetPaused')[0]).toEqual([SESSION, true])
    await openMenu()
    await expect.element(page.getByTestId('playbooks-pause')).toHaveAttribute('aria-checked', 'true')
  })

  it('"Start one now…" asks Claude to follow the playbook chosen', async () => {
    const fake = await open()
    await openMenu()
    await userEvent.click(page.getByTestId('playbooks-start'))
    await expect.element(page.getByTestId('playbooks-start-menu')).toBeVisible()
    await userEvent.click(page.getByTestId('playbooks-start-menu').getByText('Review my MR'))
    await until(() => fake.callsTo('chatSend').length === 1)
    expect(fake.callsTo('chatSend')[0]?.[1]).toBe('Follow the playbook "Review my MR": call following.')
    expect(document.querySelector('[data-testid="playbooks-menu"]')).toBeNull()
  })
})
