import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Playbook } from '@shared/playbooks/types'
import { renderApp } from './renderApp'
import { until } from './helpers'
import type { FakeApiary, FakeOptions } from './fakeApiary'
import { FIXTURE_PROJECTS } from './fakeApiary'
import { MAINTAINER_PLAYBOOKS, PARATOO, READY, REVIEW, WATCH, withFollows } from './playbookFixtures'
import { must } from './must'

/** Settings → Playbooks: playbooks save through their own commands, never the dialog's draft. */
const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
/** The element's text once it is there; empty until then. */
const text = (id: string): string => el(id)?.textContent ?? ''
const button = (id: string): HTMLButtonElement => must(document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`))

async function openPlaybooks(playbooks: Playbook[] = [], opts: FakeOptions = {}, arrange?: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp({ ...opts, playbooks }, arrange)
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-playbooks'))
  await until(() => el('playbooks-section') !== null && (playbooks.length === 0 ? el('playbooks-empty') !== null : el(`playbook-card-${must(playbooks[0]).id}`) !== null))
  return fake
}

const saved = (fake: FakeApiary, name: string): Playbook => must(fake.state.playbooks.find((p) => p.name === name))

describe('Settings → Playbooks', () => {
  it('creates a playbook from the editor, with a typed project', async () => {
    const fake = await openPlaybooks()
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.fill(page.getByTestId('playbook-name'), 'Ready for an MR')
    await userEvent.fill(page.getByTestId('playbook-when'), 'When the work is done')
    await userEvent.fill(page.getByTestId('playbook-text'), 'Run the tests on {{runner: nuwan-runner}}.')
    await userEvent.click(page.getByTestId('playbook-mode-ask'))
    await userEvent.fill(page.getByTestId('playbook-projects-input'), PARATOO)
    await userEvent.type(page.getByTestId('playbook-projects-input'), '{Enter}')
    await until(() => el(`playbook-project-chip-${PARATOO}`) !== null)
    await userEvent.click(page.getByTestId('playbook-save'))
    await until(() => fake.state.playbooks.length === 1 && el('playbook-editor') === null)
    expect(saved(fake, 'Ready for an MR')).toMatchObject({
      when: 'When the work is done', text: 'Run the tests on {{runner: nuwan-runner}}.', mode: 'ask', projects: [PARATOO], enabled: true,
    })
    expect(fake.callsTo('settingsSet')).toEqual([])
    await expect.poll(() => text(`playbook-card-${saved(fake, 'Ready for an MR').id}`)).toContain('Ask me first')
  })

  it('edits a playbook in place and keeps its id', async () => {
    const fake = await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId(`playbook-edit-${REVIEW.id}`))
    await expect.element(page.getByTestId('playbook-name')).toHaveValue('Review my MR')
    await userEvent.fill(page.getByTestId('playbook-text'), 'Start e2e on {{runner: other-runner}}.')
    await userEvent.click(page.getByTestId('playbook-save'))
    await until(() => el('playbook-editor') === null)
    expect(must(fake.state.playbooks.find((p) => p.id === REVIEW.id)).text).toBe('Start e2e on {{runner: other-runner}}.')
    expect(fake.state.playbooks).toHaveLength(3)
  })

  it('shows what is wrong under the fields and keeps Save disabled until it is fixed', async () => {
    const fake = await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.fill(page.getByTestId('playbook-name'), 'ready for an mr')
    await userEvent.fill(page.getByTestId('playbook-when'), 'Later')
    await userEvent.fill(page.getByTestId('playbook-text'), 'Use {{runner')
    await expect.poll(() => text('playbook-errors')).toContain('Another playbook is already called "ready for an mr".')
    await expect.poll(() => text('playbook-errors')).toContain('A "{{" is never closed with "}}".')
    expect(button('playbook-save').disabled).toBe(true)
    await expect.poll(() => text('playbook-errors')).toContain('Pick a project, or set default projects above')
    await userEvent.fill(page.getByTestId('playbook-name'), 'Something else')
    await userEvent.fill(page.getByTestId('playbook-text'), 'Use {{runner}}')
    await userEvent.fill(page.getByTestId('playbook-projects-input'), PARATOO)
    await until(() => el('playbook-errors') === null)
    expect(button('playbook-save').disabled).toBe(false)
    await userEvent.click(page.getByTestId('playbook-save'))
    await until(() => fake.state.playbooks.length === 4)
  })

  it('lists the fill-ins the text has, and marks them in the highlight layer', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId(`playbook-edit-${REVIEW.id}`))
    await expect.poll(() => text('playbook-fill-ins')).toContain('runner')
    await expect.poll(() => text('playbook-fill-ins')).toContain('nuwan-runner')
    const marks = [...must(el('playbook-text-highlight')).querySelectorAll('mark')].map((m) => m.textContent)
    expect(marks).toEqual(['{{runner: nuwan-runner}}'])
  })

  it('switches a playbook on and off at once', async () => {
    const fake = await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId(`playbook-enabled-${WATCH.id}`))
    await until(() => must(fake.state.playbooks.find((p) => p.id === WATCH.id)).enabled)
    await userEvent.click(page.getByTestId(`playbook-enabled-${READY.id}`))
    await until(() => !must(fake.state.playbooks.find((p) => p.id === READY.id)).enabled)
    expect(must(fake.state.playbooks.find((p) => p.id === WATCH.id)).text).toBe(WATCH.text)
  })

  it('deletes a playbook only after the confirm', async () => {
    const fake = await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId(`playbook-delete-${WATCH.id}`))
    await expect.poll(() => text('playbook-delete-dialog')).toContain('Watch for human review')
    await userEvent.click(page.getByTestId('playbook-delete-cancel'))
    await until(() => el('playbook-delete-dialog') === null)
    expect(fake.state.playbooks).toHaveLength(3)
    await userEvent.click(page.getByTestId(`playbook-delete-${WATCH.id}`))
    await userEvent.click(page.getByTestId('playbook-delete-confirm'))
    await until(() => fake.state.playbooks.length === 2 && el(`playbook-card-${WATCH.id}`) === null)
  })

  it('duplicates a playbook as "<name> copy"', async () => {
    const fake = await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId(`playbook-duplicate-${READY.id}`))
    await until(() => fake.state.playbooks.length === 4)
    const copy = saved(fake, 'Ready for an MR copy')
    expect(copy.id).not.toBe(READY.id)
    expect(copy).toMatchObject({ text: READY.text, when: READY.when, mode: READY.mode, projects: READY.projects })
  })

  it('starts a new playbook from another one with Copy from…', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.selectOptions(page.getByTestId('playbook-copy-from'), REVIEW.id)
    await expect.element(page.getByTestId('playbook-text')).toHaveValue(REVIEW.text)
    await expect.element(page.getByTestId('playbook-name')).toHaveValue('')
  })

  it('says how many sessions followed it, and lists them by title', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS, {}, withFollows)
    await expect.poll(() => text(`playbook-follows-${READY.id}`)).toContain('Followed in 2 sessions, last 2 hours ago')
    await expect.poll(() => text(`playbook-follows-${WATCH.id}`)).toContain('Not followed yet')
    await userEvent.click(page.getByTestId(`playbook-follows-open-${READY.id}`))
    await expect.poll(() => text(`playbook-follows-list-${READY.id}`)).toContain('Worktree session')
    await expect.poll(() => text(`playbook-follows-list-${READY.id}`)).toContain('Repo root session')
  })

  it('offers the GitLab projects of the folders Apiary knows', async () => {
    const projects = FIXTURE_PROJECTS.map((p) => (p.path === '/fixture/repo-c'
      ? { ...p, webLocation: { forge: 'gitlab' as const, webUrl: 'https://gitlab.example.com/team/sub/repo-c' } }
      : p.path === '/fixture/work-a' ? { ...p, webLocation: { forge: 'github' as const, webUrl: 'https://github.com/me/work-a' } } : p))
    await openPlaybooks([], { projects })
    await userEvent.click(page.getByTestId('playbook-new'))
    await expect.element(page.getByTestId('playbook-project-suggestion-team/sub/repo-c')).toBeVisible()
    expect(el('playbook-project-suggestion-me/work-a')).toBeNull()
    await userEvent.click(page.getByTestId('playbook-project-suggestion-team/sub/repo-c'))
    await expect.element(page.getByTestId('playbook-project-chip-team/sub/repo-c')).toBeVisible()
    expect(el('playbook-project-suggestion-team/sub/repo-c')).toBeNull()
  })
})
