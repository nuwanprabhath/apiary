import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Playbook } from '@shared/playbooks/types'
import { renderApp } from './renderApp'
import { until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { PARATOO, READY } from './playbookFixtures'
import { must } from './must'

/**
 * Settings → Playbooks' default projects: a playbook with none of its own applies in them, so a new
 * one needs only its words; a path typed and not added is kept on Save.
 */
const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string): string => el(id)?.textContent ?? ''

/** The maintainer's three newer playbooks were saved with no projects. */
const TICKET: Playbook = { ...READY, id: '9c4a6f5d-4e31-4f4d-8a01-5d8e1f2a3b44', name: 'Working on ticket', projects: [] }

async function openPlaybooks(playbooks: Playbook[], defaults: string[] = []): Promise<FakeApiary> {
  const { fake } = await renderApp({ playbooks, playbookDefaults: defaults })
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-playbooks'))
  await until(() => el('playbook-defaults') !== null)
  return fake
}

async function fillWords(name: string): Promise<void> {
  await userEvent.click(page.getByTestId('playbook-new'))
  await userEvent.fill(page.getByTestId('playbook-name'), name)
  await userEvent.fill(page.getByTestId('playbook-when'), 'When the ticket is done')
  await userEvent.fill(page.getByTestId('playbook-text'), 'Move the ticket to Done.')
}

describe('Settings → Playbooks → default projects', () => {
  it('warns on a playbook that applies nowhere, and the warning goes once a default project is set', async () => {
    const fake = await openPlaybooks([READY, TICKET])
    await expect.poll(() => text(`playbook-no-project-${TICKET.id}`)).toBe('Applies to no project yet')
    expect(el(`playbook-no-project-${READY.id}`)).toBeNull()
    await userEvent.fill(page.getByTestId('playbook-defaults-input'), PARATOO)
    await userEvent.type(page.getByTestId('playbook-defaults-input'), '{Enter}')
    await until(() => el(`playbook-default-chip-${PARATOO}`) !== null)
    expect(fake.state.playbookDefaults).toEqual([PARATOO])
    await until(() => el(`playbook-uses-defaults-${TICKET.id}`) !== null)
    expect(el(`playbook-no-project-${TICKET.id}`)).toBeNull()
  })

  it('a new playbook starts on the default projects and saves with none of its own', async () => {
    const fake = await openPlaybooks([READY], [PARATOO])
    await fillWords('Close the ticket')
    expect(text('playbook-projects-default')).toContain(`Uses the default projects (${PARATOO})`)
    await userEvent.click(page.getByTestId('playbook-save'))
    await until(() => el('playbook-editor') === null)
    expect(must(fake.state.playbooks.find((p) => p.name === 'Close the ticket')).projects).toEqual([])
  })

  it('"Choose projects for this one" gives it its own, and "Use the default projects instead" goes back', async () => {
    const fake = await openPlaybooks([READY], [PARATOO])
    await fillWords('Close the ticket')
    await userEvent.click(page.getByTestId('playbook-projects-choose'))
    await userEvent.fill(page.getByTestId('playbook-projects-input'), 'paratoo/apps/paratoo-core')
    await userEvent.click(page.getByTestId('playbook-projects-add'))
    await until(() => el('playbook-project-chip-paratoo/apps/paratoo-core') !== null)
    await userEvent.click(page.getByTestId('playbook-projects-use-default'))
    await until(() => el('playbook-projects-default') !== null)
    await userEvent.click(page.getByTestId('playbook-projects-choose'))
    await userEvent.fill(page.getByTestId('playbook-projects-input'), 'paratoo/apps/paratoo-core')
    await userEvent.click(page.getByTestId('playbook-save'))
    await until(() => el('playbook-editor') === null)
    expect(must(fake.state.playbooks.find((p) => p.name === 'Close the ticket')).projects).toEqual(['paratoo/apps/paratoo-core'])
  })

  it('with no default projects, a playbook with no project cannot be saved and says why', async () => {
    const fake = await openPlaybooks([READY])
    await fillWords('Close the ticket')
    await expect.poll(() => text('playbook-errors')).toContain('Pick a project, or set default projects above: a playbook applies only in its projects.')
    expect(must(document.querySelector<HTMLButtonElement>('[data-testid="playbook-save"]')).disabled).toBe(true)
    expect(fake.state.playbooks).toHaveLength(1)
  })

  it('adds a project path typed and not added when Save playbook is pressed', async () => {
    const fake = await openPlaybooks([READY])
    await fillWords('Close the ticket')
    await userEvent.fill(page.getByTestId('playbook-projects-input'), ` ${PARATOO}/ `)
    await userEvent.click(page.getByTestId('playbook-save'))
    await until(() => el('playbook-editor') === null)
    expect(must(fake.state.playbooks.find((p) => p.name === 'Close the ticket')).projects).toEqual([PARATOO])
  })

  it('adds a project path typed and not added on the dialog\'s Save too', async () => {
    const fake = await openPlaybooks([READY])
    await fillWords('Close the ticket')
    await userEvent.fill(page.getByTestId('playbook-projects-input'), PARATOO)
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => el('settings-dialog') === null)
    expect(must(fake.state.playbooks.find((p) => p.name === 'Close the ticket')).projects).toEqual([PARATOO])
  })
})
