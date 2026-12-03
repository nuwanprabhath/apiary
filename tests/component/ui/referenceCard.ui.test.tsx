import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ForgeRefDetails } from '@shared/domain/forgeRef'
import { renderApp } from '../renderApp'
import { message } from '../fakeApiary'
import { mouse, sidebarSession, until } from '../helpers'
import { must } from '../must'
import { reviewUi } from './review'

const MR: ForgeRefDetails = {
  kind: 'mr', iid: 2113, title: 'core: trim the oversized state dump before it reaches Sentry, and report a failed dump as one event',
  state: 'open', draft: true, author: 'nuwan', assignees: ['nuwan'], reviewers: ['LukeDerby', 'HuyHHV'],
  labels: ['release::1.0.13', 'webapp', 'needs-review', 'core'], milestone: '1.0.13', updatedAt: Date.parse('2026-12-01T03:00:00Z'),
  comments: 12, sourceBranch: '3278-core-trim-oversized-state-dump', targetBranch: 'dev/1.0.13', pipeline: 'failed',
  summary: 'The state dump the webapp sends when a sync fails is several megabytes, and Sentry drops it. This trims it to the parts a triage needs and sends one event.',
}

const PIPELINE: ForgeRefDetails = {
  kind: 'pipeline', id: 3141270415, status: 'failed', name: 'build+unit @perentie-runner', ref: null, sha: '5188f0a8812c4e9d', mr: 1831,
  source: 'merge_request_event', user: 'nuwan', createdAt: Date.parse('2026-12-02T01:00:00Z'), finishedAt: Date.parse('2026-12-02T01:34:12Z'),
  durationS: 2052,
  jobs: {
    counts: [{ status: 'success', count: 19 }, { status: 'failed', count: 2 }, { status: 'skipped', count: 1 }],
    failed: [{ name: 'webapp-unit-test-with-a-long-name-that-wraps', stage: 'test', allowFailure: false }, { name: 'lint-docs', stage: 'lint', allowFailure: true }],
    running: [],
  },
}

/** Resting on a `!N` in a message: the card while it is read, and with what the forge said. */
describe('UI: the reference hover card', () => {
  it('a merge request with everything filled in, and one that cannot be read', async () => {
    await renderApp({
      sessions: [{
        sessionId: '00000000-0000-4000-8000-0000000000f4', title: 'Refs', projectPath: '/fixture/work-a', gitBranch: 'main',
        messages: [message('u1', 'user', 'status?'), message('a1', 'assistant', 'Waiting on !2113; #404 is gone. Pipeline [3141270415](https://gitlab.com/group/project/-/pipelines/3141270415) failed.')],
      }],
      forgeRefs: [MR, PIPELINE],
    }, (f) => { must(f.state.projects.find((p) => p.path === '/fixture/work-a')).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' } })
    await userEvent.click(sidebarSession('Refs'))
    await until(() => document.querySelectorAll('a.ref-link').length === 2)
    const hover = async (text: string): Promise<void> => {
      const a = must([...document.querySelectorAll<HTMLElement>('a.ref-link')].find((l) => l.textContent === text))
      const r = a.getBoundingClientRect()
      await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
    }
    await reviewUi('reference card merge request', {
      open: async () => { await hover('!2113'); await until(() => document.querySelector('[data-testid="reference-card-title"]') !== null) },
    })
    await reviewUi('reference card pipeline', {
      open: async () => {
        // The merge request's card, still open, can cover this link in a narrow window.
        await userEvent.keyboard('{Escape}')
        const a = must([...document.querySelectorAll<HTMLElement>('.markdown a[href]')].find((l) => l.textContent === '3141270415'))
        const r = a.getBoundingClientRect()
        await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
        await until(() => document.querySelector('[data-testid="reference-card-failed"]') !== null)
      },
    })
    await reviewUi('reference card unavailable', {
      open: async () => { await hover('#404'); await until(() => document.querySelector('[data-testid="reference-card-unavailable"]') !== null) },
    })
  })
})
