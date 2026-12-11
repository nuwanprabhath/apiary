import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Playbook } from '@shared/playbooks/types'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import type { FakeApiary } from '../fakeApiary'
import { FIXTURE_PROJECTS } from '../fakeApiary'
import { MAINTAINER_PLAYBOOKS, PARATOO, READY, REVIEW, WATCH, withFollows } from '../playbookFixtures'
import { reviewUi, type UiWidth } from './review'

const WIDTHS: UiWidth[] = [620, 1000]

/** The fixture's repository on GitLab, so the editor has a known project to offer. */
const PROJECTS = FIXTURE_PROJECTS.map((p) => (p.path === '/fixture/repo-c'
  ? { ...p, webLocation: { forge: 'gitlab' as const, webUrl: 'https://gitlab.example.com/paratoo/apps/paratoo-mobile' } }
  : p))

async function openPlaybooks(playbooks: Playbook[], arrange?: (fake: FakeApiary) => void): Promise<void> {
  const { fake } = await renderApp({ playbooks, projects: PROJECTS }, arrange)
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-playbooks'))
  await until(() => document.querySelector('[data-testid="playbooks-section"]') !== null && document.querySelector('[data-testid="playbooks-section"] [data-testid^="playbook-"]') !== null)
}

describe('UI: Settings → Playbooks', () => {
  it('playbooks: none yet', async () => {
    await openPlaybooks([])
    await reviewUi('playbooks empty', { widths: WIDTHS })
  })

  it('playbooks: the maintainer\'s three, one followed list open', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS, withFollows)
    await userEvent.click(page.getByTestId(`playbook-follows-open-${MAINTAINER_PLAYBOOKS[0]?.id ?? ''}`))
    await reviewUi('playbooks three', { widths: WIDTHS })
  })

  it('playbooks: a new one with errors', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.fill(page.getByTestId('playbook-name'), 'Review my MR')
    await userEvent.fill(page.getByTestId('playbook-text'), 'Run e2e on {{Runner}} and wait for {{mr')
    await until(() => document.querySelector('[data-testid="playbook-errors"]') !== null)
    document.querySelector('[data-testid="playbook-editor"]')?.scrollIntoView({ block: 'start' })
    await reviewUi('playbooks editor error', { widths: WIDTHS })
  })

  it('playbooks: editing one with fill-ins', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId(`playbook-edit-${REVIEW.id}`))
    await until(() => document.querySelector('[data-testid="playbook-fill-ins"]') !== null)
    document.querySelector('[data-testid="playbook-fill-ins"]')?.scrollIntoView({ block: 'end' })
    await reviewUi('playbooks editor fill-ins', { widths: WIDTHS })
  })

  it('playbooks: Cancel with an open playbook asks before discarding it', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.fill(page.getByTestId('playbook-name'), 'Working on a ticket')
    await userEvent.click(page.getByTestId('settings-cancel'))
    await until(() => document.querySelector('[data-testid="settings-discard-dialog"]') !== null)
    await reviewUi('playbooks discard question', { widths: WIDTHS })
  })

  it('playbooks: the dialog\'s Save refused an open playbook', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    await userEvent.click(page.getByTestId('playbook-new'))
    await userEvent.fill(page.getByTestId('playbook-name'), 'Working on a ticket')
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => document.querySelector('[data-testid="playbook-errors"]') !== null)
    await reviewUi('playbooks dialog save refused', { widths: WIDTHS })
  })

  it('playbooks: one that applies to no project, with no default projects', async () => {
    await openPlaybooks([READY, { ...REVIEW, projects: [] }])
    await until(() => document.querySelector(`[data-testid="playbook-no-project-${REVIEW.id}"]`) !== null)
    await reviewUi('playbooks no project warning', { widths: WIDTHS })
  })

  it('playbooks: a new one on the default projects, with a long project path', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS, (f) => { f.state.playbookDefaults = [PARATOO, 'paratoo/apps/a-much-longer-project-name-for-the-field-app-exports'] })
    await userEvent.click(page.getByTestId('playbook-new'))
    await until(() => document.querySelector('[data-testid="playbook-projects-default"]') !== null)
    await reviewUi('playbooks editor default projects', { widths: WIDTHS })
  })

  it('playbooks: a card dragged over the top of the first', async () => {
    await openPlaybooks(MAINTAINER_PLAYBOOKS)
    const transfer = new DataTransfer()
    const at = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? document.body
    await reviewUi('playbooks drag in progress', {
      widths: WIDTHS,
      open: async () => {
        at(`playbook-move-${WATCH.id}`).dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
        await until(() => at(`playbook-card-${WATCH.id}`).dataset.dragging === 'true')
        const r = at(`playbook-card-${READY.id}`).getBoundingClientRect()
        at(`playbook-card-${READY.id}`).dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: r.x + 20, clientY: r.y + 4 }))
        await until(() => at(`playbook-card-${READY.id}`).dataset.drop === 'before')
      },
      close: async () => {
        at(`playbook-move-${WATCH.id}`).dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }))
        await until(() => document.querySelector('[data-dragging="true"]') === null)
      },
    })
  })
})
