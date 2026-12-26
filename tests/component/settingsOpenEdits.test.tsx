import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Playbook } from '@shared/playbooks/types'
import type { ResidentConfig } from '@shared/domain/residents'
import { REGENT_KIND } from '@shared/domain/residents'
import { renderApp } from './renderApp'
import { until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { MAINTAINER_PLAYBOOKS, PARATOO, REVIEW } from './playbookFixtures'
import { must } from './must'

/**
 * The Settings dialog's Save, Cancel and Escape cover the edits a section holds of its own (an
 * open playbook editor): Save saves them, a refusal keeps the dialog open, Cancel asks first.
 */
const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const value = (id: string): string => must(document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-testid="${id}"]`)).value

const regent: ResidentConfig = {
  id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, model: 'sonnet', digestModel: 'haiku',
  schedule: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }, pauseAboveUsagePercent: 70, permissionMode: 'auto', digestLookback: null, options: {}, cycleEveryMinutes: null,
}

async function openSection(section: string, playbooks: Playbook[] = MAINTAINER_PLAYBOOKS): Promise<FakeApiary> {
  const { fake } = await renderApp({ playbooks, settings: { residents: [regent] } })
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId(`settings-nav-${section}`))
  return fake
}

async function typeNewPlaybook(name: string): Promise<void> {
  await until(() => el('playbook-new') !== null)
  await userEvent.click(page.getByTestId('playbook-new'))
  await userEvent.fill(page.getByTestId('playbook-name'), name)
  await userEvent.fill(page.getByTestId('playbook-when'), 'When the work is done')
  await userEvent.fill(page.getByTestId('playbook-text'), 'Write the release notes.')
  await userEvent.fill(page.getByTestId('playbook-projects-input'), PARATOO)
  await userEvent.click(page.getByTestId('playbook-projects-add'))
  await until(() => el(`playbook-project-chip-${PARATOO}`) !== null)
}

describe('Settings dialog → a section\'s open edits', () => {
  it('saves an open new playbook on the dialog\'s Save, then closes', async () => {
    const fake = await openSection('playbooks')
    await typeNewPlaybook('Release notes')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => el('settings-dialog') === null)
    expect(must(fake.state.playbooks.find((p) => p.name === 'Release notes'))).toMatchObject({
      when: 'When the work is done', text: 'Write the release notes.', projects: [PARATOO],
    })
  })

  it('keeps the dialog open on Playbooks and says why when the open playbook cannot be saved', async () => {
    const fake = await openSection('playbooks')
    await until(() => el('playbook-new') !== null)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.fill(page.getByTestId('playbook-name'), 'Half done')
    await userEvent.click(page.getByTestId('settings-nav-sessions'))
    await userEvent.click(page.getByTestId('settings-save'))
    await expect.poll(() => el('playbook-errors')?.textContent ?? '').toContain('Say when it applies.')
    expect(el('settings-dialog')).not.toBeNull()
    expect(value('playbook-name')).toBe('Half done')
    expect(fake.state.playbooks).toHaveLength(3)
    expect(fake.callsTo('settingsSet')).toEqual([])
  })

  it('asks before Cancel drops an open playbook, and Keep editing keeps the text', async () => {
    const fake = await openSection('playbooks')
    await typeNewPlaybook('Keep me')
    await userEvent.click(page.getByTestId('settings-cancel'))
    await expect.element(page.getByTestId('settings-discard-dialog')).toBeVisible()
    expect(el('settings-discard-dialog')?.textContent).toContain('Discard unsaved changes in Playbooks?')
    await userEvent.click(page.getByTestId('settings-discard-keep'))
    await until(() => el('settings-discard-dialog') === null)
    expect(el('settings-dialog')).not.toBeNull()
    expect(value('playbook-name')).toBe('Keep me')

    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('settings-discard-dialog')).toBeVisible()
    await userEvent.click(page.getByTestId('settings-discard-confirm'))
    await until(() => el('settings-dialog') === null)
    expect(fake.state.playbooks).toHaveLength(3)
  })

  it('keeps an open playbook while the dialog shows another section', async () => {
    await openSection('playbooks')
    await until(() => el(`playbook-edit-${REVIEW.id}`) !== null)
    await userEvent.click(page.getByTestId(`playbook-edit-${REVIEW.id}`))
    await userEvent.fill(page.getByTestId('playbook-name'), 'Review my MR, twice')
    await userEvent.click(page.getByTestId('settings-nav-sessions'))
    await until(() => el('playbook-editor') === null)
    await userEvent.click(page.getByTestId('settings-nav-playbooks'))
    await until(() => el('playbook-editor') !== null)
    expect(value('playbook-name')).toBe('Review my MR, twice')
  })

  it('closes on Cancel without asking when an opened playbook was not typed in', async () => {
    await openSection('playbooks')
    await until(() => el('playbook-new') !== null)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.click(page.getByTestId('settings-cancel'))
    await until(() => el('settings-dialog') === null)
    expect(el('settings-discard-dialog')).toBeNull()
  })

  it('adds the account whose name is typed in "Add account…" on the dialog\'s Save, and asks on Cancel', async () => {
    const fake = await openSection('provider-claude')
    await userEvent.click(page.getByTestId('account-add'))
    await userEvent.fill(page.getByTestId('account-name'), 'Work')
    await userEvent.click(page.getByTestId('settings-cancel'))
    await expect.element(page.getByTestId('settings-discard-dialog')).toBeVisible()
    expect(el('settings-discard-dialog')?.textContent).toContain('Discard unsaved changes in Claude?')
    await userEvent.click(page.getByTestId('settings-discard-keep'))
    expect(value('account-name')).toBe('Work')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => el('settings-dialog') === null)
    expect(fake.state.accounts.accounts.map((a) => a.label)).toEqual(['Main', 'Work'])
  })

  it('stores a typed Slack token on the dialog\'s Save', async () => {
    const fake = await openSection('slack')
    await until(() => el('slack-token') !== null)
    await userEvent.fill(page.getByTestId('slack-token'), 'xoxb-typed')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => el('settings-dialog') === null)
    expect(fake.callsTo('slackConfigure')).toEqual([[{ token: 'xoxb-typed' }]])
  })

  it('asks before Escape drops a resident\'s typed name, and keeps it on Keep editing', async () => {
    const fake = await openSection('residents')
    await until(() => el('resident-name-regent') !== null)
    await userEvent.fill(page.getByTestId('resident-name-regent'), 'Queen Bee')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('settings-discard-dialog')).toBeVisible()
    expect(el('settings-discard-dialog')?.textContent).toContain('Residents')
    await userEvent.click(page.getByTestId('settings-discard-keep'))
    expect(value('resident-name-regent')).toBe('Queen Bee')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => el('settings-dialog') === null)
    expect(must(fake.state.settings.residents[0]).name).toBe('Queen Bee')
  })
})
