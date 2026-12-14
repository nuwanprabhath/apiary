import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { message, withMrDesk, withRegent, withScout } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'

const refLinks = (): Array<[string, string]> =>
  [...document.querySelectorAll('[data-testid="resident-popup"] a.ref-link')].map((a) => [a.textContent, a.getAttribute('href') ?? ''])

/** Gives the resident `id` the `project` option, as Settings would store it. */
function withProject(fake: FakeApiary, id: string, project: string): void {
  fake.state.settings = {
    ...fake.state.settings,
    residents: fake.state.settings.residents.map((c) => (c.id === id ? { ...c, options: { ...c.options, project } } : c)),
  }
}

async function openChat(id: string, arrange: (fake: FakeApiary) => void): Promise<void> {
  await renderApp({}, arrange)
  await until(() => document.querySelector(`[data-testid="resident-badge-${id}"]`) !== null)
  await userEvent.click(document.querySelector(`[data-testid="resident-badge-${id}"]`)!)
  await until(() => document.querySelector('[data-testid="resident-popup"] .resident-msg-assistant') !== null)
}

describe('references in a resident\'s chat', () => {
  it('Scout links #N and !N to its GitLab project, and group/project#N to that project', async () => {
    await openChat('scout', (f) => {
      withScout(f)
      withProject(f, 'scout', 'https://gitlab.example.com/team/app.git')
      f.state.residentHistory.set('scout', [message('assistant', 'Pick up #3301 next; !1830 touches it, and other/lib#12 is upstream.')])
    })
    await expect.poll(refLinks).toEqual([
      ['#3301', 'https://gitlab.example.com/team/app/-/issues/3301'],
      ['!1830', 'https://gitlab.example.com/team/app/-/merge_requests/1830'],
      ['other/lib#12', 'https://gitlab.example.com/other/lib/-/issues/12'],
    ])
  })

  it('the MR desk still links to its project', async () => {
    await openChat('mr-desk', (f) => {
      withMrDesk(f)
      withProject(f, 'mr-desk', 'group/project')
      f.state.residentHistory.set('mr-desk', [message('assistant', 'Reviewed !1830 for #2592.')])
    })
    await expect.poll(refLinks).toEqual([
      ['!1830', 'https://gitlab.com/group/project/-/merge_requests/1830'],
      ['#2592', 'https://gitlab.com/group/project/-/issues/2592'],
    ])
  })

  it('Regent, which has no project of its own, links to the one the MR desk and Scout name, written either way', async () => {
    await openChat('regent', (f) => {
      withRegent(f)
      withMrDesk(f)
      withScout(f)
      withProject(f, 'mr-desk', 'https://gitlab.com/ternandsparrow/paratoo-fdcp')
      withProject(f, 'scout', 'ternandsparrow/paratoo-fdcp')
      f.state.residentHistory.set('regent', [message('assistant', '!1474: the MR desk was idle.')])
    })
    await expect.poll(refLinks).toEqual([['!1474', 'https://gitlab.com/ternandsparrow/paratoo-fdcp/-/merge_requests/1474']])
  })
})
