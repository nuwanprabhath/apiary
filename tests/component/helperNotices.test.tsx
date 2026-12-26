/** What a person is told where an agent behind a helper, or for a new worktree, cannot run. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ProviderInfo } from '@shared/domain/provider'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { fakeRef, type FakeApiary } from './fakeApiary'
import { must } from './must'
import { arrangeProviders } from './providersKit'
import { twoProviders, withProviders } from './providerFixtures'
import { withRegent } from './residentFixtures'

const q = (testId: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const noClaude: Partial<ProviderInfo> = { readiness: 'not-found' }
const claudeGone = (fake: FakeApiary): void => { arrangeProviders(fake, { claude: noClaude }) }

/** "+" on the git folder, then "New worktree…". */
async function openWorktreeDialog(): Promise<void> {
  const row = [...document.querySelectorAll<HTMLElement>('[data-testid="project-toggle"]')]
    .find((t) => t.querySelector('.project-label')?.textContent === 'repo-c')?.closest<HTMLElement>('.project-row-wrap')
  await userEvent.click(must(row?.querySelector<HTMLElement>('[data-testid="new-session-button"]')))
  await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
  await until(() => q('new-worktree-dialog') !== null)
}

const pressed = (): string | undefined =>
  document.querySelector('.provider-choice [aria-pressed="true"]')?.textContent

/** Names a worktree and picks `dev` to check out, which makes it and starts its session. */
async function makeWorktree(): Promise<void> {
  await userEvent.type(page.getByTestId('new-worktree-name'), 'species-list')
  await userEvent.click(page.getByTestId('new-worktree-next'))
  await userEvent.click(page.getByTestId('new-worktree-local-row').filter({ hasText: 'dev' }))
}

describe('a new worktree', () => {
  const refs = { local: [fakeRef('main'), fakeRef('dev')] }

  it('passes over a default agent that cannot start', async () => {
    const { fake } = await renderApp({ refs }, withProviders({}, {}, twoProviders({ readiness: 'not-found' }, 'antigravity')))
    await until(() => document.querySelector('.provider-badge') !== null)
    await openWorktreeDialog()
    expect(pressed()).toBe('Claude')
    await makeWorktree()
    await until(() => fake.callsTo('worktreeCreate').length === 1)
    expect(fake.callsTo('worktreeCreate')[0]?.[2]).toEqual({ provider: 'claude' })
  })

  it('takes the other agent when Claude is not found, not Claude by name', async () => {
    const { fake } = await renderApp({ refs }, (f) => { withProviders({}, {})(f); claudeGone(f) })
    await until(() => document.querySelector('.provider-badge') !== null)
    await openWorktreeDialog()
    expect(pressed()).toBe('Antigravity')
    await makeWorktree()
    await until(() => fake.callsTo('worktreeCreate').length === 1)
    expect(fake.callsTo('worktreeCreate')[0]?.[2]).toEqual({ provider: 'antigravity' })
  })

  it('makes nothing when no agent can start, and leads to where one is set up', async () => {
    const { fake } = await renderApp({ refs }, claudeGone)
    await openWorktreeDialog()
    await expect.element(page.getByTestId('helper-notice')).toMatchTextContent('Claude was not found.')
    expect(q('new-worktree-name')).toBeNull()
    await userEvent.click(page.getByTestId('helper-set-up'))
    await until(() => q('settings-dialog') !== null)
    expect(q('new-worktree-dialog')).toBeNull()
    await expect.element(page.getByTestId('provider-block-claude')).toBeVisible()
    expect(fake.callsTo('worktreeCreate')).toEqual([])
  })
})

const SECTIONS = [['themes', 'themes-section'], ['pets', 'pets-section'], ['residents', 'residents-section'], ['slack', 'slack-section']] as const

async function openSection(id: string, marker: string): Promise<void> {
  await userEvent.click(page.getByTestId(`settings-nav-${id}`))
  await until(() => q(marker) !== null)
}

describe('settings that need Claude', () => {
  it('say so at the top while it is not found', async () => {
    const { fake } = await renderApp({}, claudeGone)
    fake.emit('openSettingsDialog')
    await until(() => q('settings-dialog') !== null)
    for (const [id, marker] of SECTIONS) {
      await openSection(id, marker)
      await expect.element(page.getByTestId('helper-notice')).toMatchTextContent('Claude was not found.')
    }
  })

  it('move the open dialog to Claude’s page from “Set it up”', async () => {
    const { fake } = await renderApp({}, claudeGone)
    fake.emit('openSettingsDialog')
    await until(() => q('settings-dialog') !== null)
    await openSection('pets', 'pets-section')
    await userEvent.click(page.getByTestId('helper-set-up'))
    await expect.element(page.getByTestId('provider-block-claude')).toBeVisible()
    expect(q('pets-section')).toBeNull()
  })

  it('say nothing while it can run', async () => {
    const { fake } = await renderApp()
    fake.emit('openSettingsDialog')
    await until(() => q('settings-dialog') !== null)
    for (const [id, marker] of SECTIONS) {
      await openSection(id, marker)
      expect(q('helper-notice')).toBeNull()
    }
  })
})

describe('a resident’s popup', () => {
  it('says Claude is not found, ahead of anything else to set up', async () => {
    await renderApp({}, (f) => { withRegent(f); claudeGone(f) })
    await until(() => q('resident-badge-regent') !== null)
    await userEvent.click(must(q('resident-badge-regent')))
    await expect.element(page.getByTestId('resident-setup')).toMatchTextContent('Claude was not found.')
    await userEvent.click(page.getByRole('button', { name: 'Set it up' }))
    await until(() => q('settings-dialog') !== null)
    await expect.element(page.getByTestId('provider-block-claude')).toBeVisible()
  })
})
