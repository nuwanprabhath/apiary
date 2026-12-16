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

  it('"Refresh playbooks" reads them again, asking main for a fresh answer', async () => {
    const fake = await open()
    await openMenu()
    expect(document.querySelectorAll('[data-testid="playbooks-menu-row"]')).toHaveLength(2)
    // A playbook main has now but never announced (another machine's file, a missed signal).
    fake.state.playbooks = MAINTAINER_PLAYBOOKS.map((p) => ({ ...p, enabled: true }))
    await userEvent.click(page.getByTestId('playbooks-refresh'))
    await until(() => document.querySelectorAll('[data-testid="playbooks-menu-row"]').length === 3)
    expect(fake.callsTo('playbooksSessionInfo')).toContainEqual([SESSION, true])
    expect(document.querySelector('[data-testid="playbooks-menu"]')).not.toBeNull()
  })

  it('lists a playbook saved while the menu was closed when it opens, with no Refresh', async () => {
    const fake = await open()
    await expect.poll(chipText).toBe('Playbooks 2')
    await fake.playbooksSave({ id: null, name: 'Close the ticket', when: 'After the MR merges', text: 'Move the ticket to Done.', mode: 'follow', projects: [PARATOO], enabled: true })
    await openMenu()
    await until(() => document.querySelectorAll('[data-testid="playbooks-menu-row"]').length === 3)
    expect(document.querySelector('[data-testid="playbooks-menu"]')?.textContent).toContain('Close the ticket')
  })

  it('offers only Refresh, under the restart note, when the running claude started without playbooks', async () => {
    await open({ chat: false })
    await userEvent.click(page.getByTestId('resume-button'))
    await userEvent.click(page.getByTestId('view-transcript'))
    await expect.poll(chipText).toBe('Playbooks apply after a restart')
    await openMenu()
    await expect.element(page.getByTestId('playbooks-restart-note')).toBeVisible()
    await expect.element(page.getByTestId('playbooks-refresh')).toBeVisible()
    expect(document.querySelector('[data-testid="playbooks-pause"]')).toBeNull()
    expect(document.querySelector('[data-testid="playbooks-start"]')).toBeNull()
  })

  it('the pencil on a row opens Settings → Playbooks with that playbook\'s editor', async () => {
    await open()
    await openMenu()
    await userEvent.click(page.getByTestId(`playbooks-edit-${REVIEW.id}`))
    await expect.element(page.getByTestId('playbook-editor')).toBeVisible()
    await expect.element(page.getByTestId('playbook-name')).toHaveValue('Review my MR')
    await expect.element(page.getByTestId('settings-nav-playbooks')).toHaveAttribute('data-active', 'true')
    expect(document.querySelector('[data-testid="playbooks-menu"]')).toBeNull()
  })

  describe('Refresh playbooks', () => {
    const notice = (): string => document.querySelector('[data-testid="notification-message"]')?.textContent ?? ''
    const refresh = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="playbooks-refresh"]')!
    const info = (n: number) => ({ launchedWith: false, project: PARATOO, playbooks: MAINTAINER_PLAYBOOKS.slice(0, n).map((p) => ({ id: p.id, name: p.name, mode: p.mode })), paused: false, lastFollowed: null })

    it('refresh shows busy then reports the count', async () => {
      const fake = await open()
      await openMenu()
      let release: () => void = () => undefined
      fake.override('playbooksSessionInfo', async (_id, fresh) => {
        if (fresh === true) await new Promise<void>((r) => { release = r })
        return info(2)
      })
      await userEvent.click(refresh())
      await expect.poll(() => refresh().getAttribute('aria-busy')).toBe('true')
      expect(refresh().hasAttribute('disabled')).toBe(true)
      expect(refresh().querySelector('.spinner')).not.toBeNull()
      release()
      await expect.poll(notice).toBe('Playbooks refreshed: 2 available')
      expect(refresh().hasAttribute('disabled')).toBe(false)
    })

    it('a failed refresh reports the error', async () => {
      const fake = await open()
      await openMenu()
      fake.override('playbooksSessionInfo', async (_id, fresh) => {
        if (fresh === true) throw new Error('remote unreachable')
        return info(1)
      })
      await userEvent.click(refresh())
      await expect.poll(notice).toContain('Could not refresh playbooks')
    })

    it('a second click while busy does nothing', async () => {
      const fake = await open()
      await openMenu()
      let release: () => void = () => undefined
      fake.override('playbooksSessionInfo', async (_id, fresh) => {
        if (fresh === true) await new Promise<void>((r) => { release = r })
        return info(1)
      })
      await userEvent.click(refresh())
      await expect.poll(() => refresh().getAttribute('aria-busy')).toBe('true')
      refresh().click()
      refresh().click()
      release()
      await expect.poll(notice).toBe('Playbooks refreshed: 1 available')
      expect(fake.callsTo('playbooksSessionInfo').filter((c) => c[1] === true)).toHaveLength(1)
    })
  })
})
