import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ForgeRefDetails } from '@shared/domain/forgeRef'
import { renderApp } from './renderApp'
import { message, type FakeSession } from './fakeApiary'
import { mouse, sidebarSession, until } from './helpers'
import { must } from './must'

const SESSION: FakeSession = {
  sessionId: '00000000-0000-4000-8000-0000000000f3',
  title: 'Reference hover',
  projectPath: '/fixture/work-a',
  gitBranch: 'main',
  messages: [
    message('u1', 'user', 'What is left?'),
    message('a1', 'assistant', 'check that !2113 is merged, then [#3119](https://gitlab.com/group/project/-/issues/3119) and #404'),
  ],
}

const MR: ForgeRefDetails = {
  kind: 'mr', iid: 2113, title: 'Trim oversized state dump', state: 'open', draft: false, author: 'nuwan',
  assignees: ['nuwan'], reviewers: ['LukeDerby'], labels: ['release::1.0.13', 'webapp'], milestone: '1.0.13',
  updatedAt: Date.parse('2026-12-01T03:00:00Z'), comments: 4, sourceBranch: '3278-core-trim', targetBranch: 'dev/1.0.13',
  pipeline: 'failed', summary: 'The state dump is too big for Sentry.',
}
const ISSUE: ForgeRefDetails = { ...MR, kind: 'issue', iid: 3119, title: 'Report a failed state dump as one Sentry event', state: 'closed', reviewers: [], sourceBranch: null, targetBranch: null, pipeline: null }

async function openChat() {
  const { fake } = await renderApp({ sessions: [SESSION], forgeRefs: [MR, ISSUE] }, (f) => {
    must(f.state.projects.find((p) => p.path === SESSION.projectPath)).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }
  })
  await userEvent.click(sidebarSession('Reference hover'))
  await until(() => document.querySelectorAll('.markdown a[href]').length === 3)
  return fake
}

const linkTo = (text: string): HTMLElement => must([...document.querySelectorAll<HTMLElement>('.markdown a[href]')].find((a) => a.textContent === text))
async function hover(el: HTMLElement): Promise<void> {
  const r = el.getBoundingClientRect()
  await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
}
const card = (): HTMLElement | null => document.querySelector('[data-testid="reference-card"]')

const PIPELINE: ForgeRefDetails = {
  kind: 'pipeline', id: 3141270415, status: 'failed', name: 'build+unit', ref: null, sha: '5188f0a8812c4e9d', mr: 1831, source: 'merge_request_event',
  user: 'nuwan', createdAt: null, finishedAt: Date.parse('2026-12-02T01:34:12Z'), durationS: 2052,
  jobs: { counts: [{ status: 'success', count: 21 }, { status: 'failed', count: 1 }], failed: [{ name: 'webapp-unit-test', stage: 'test', allowFailure: false }], running: [] },
}

describe('the hover card on a pipeline link', () => {
  it('rests on a pipeline number Claude linked and says how it went and which job failed', async () => {
    const run: FakeSession = {
      ...SESSION, sessionId: '00000000-0000-4000-8000-0000000000f5', title: 'Pipeline hover',
      messages: [message('u1', 'user', 'how did it go?'), message('a1', 'assistant', 'The !1831 pipeline [3141270415](https://gitlab.com/group/project/-/pipelines/3141270415) has finished.')],
    }
    const { fake } = await renderApp({ sessions: [run], forgeRefs: [PIPELINE] })
    await userEvent.click(sidebarSession('Pipeline hover'))
    await until(() => [...document.querySelectorAll('.markdown a[href]')].some((a) => a.textContent === '3141270415'))
    await hover(linkTo('3141270415'))
    await until(() => (card()?.querySelector('[data-testid="reference-card-failed"]') ?? null) !== null)
    const c = must(card())
    expect(c.textContent).toContain('Pipeline #3141270415')
    expect(must(c.querySelector('[data-testid="reference-card-state"]')).textContent).toBe('Failed')
    expect(must(c.querySelector('[data-testid="reference-card-jobs"]')).textContent).toBe('21 passed · 1 failed')
    expect(must(c.querySelector('[data-testid="reference-card-failed"]')).textContent).toContain('webapp-unit-test · test')
    for (const text of ['!1831', '5188f0a881', 'nuwan (merge request)', '34m 12s']) expect(c.textContent).toContain(text)
    expect(fake.callsTo('forgeRefDetails')).toEqual([['https://gitlab.com/group/project/-/pipelines/3141270415']])
    expect(getComputedStyle(c).visibility).toBe('visible')
  })

  it('says how long a failed pipeline took, not that it is running, when GitLab gives no finish time', async () => {
    const run: FakeSession = {
      ...SESSION, sessionId: '00000000-0000-4000-8000-0000000000f6', title: 'Pipeline no finish',
      messages: [message('u1', 'user', 'how did it go?'), message('a1', 'assistant', 'Pipeline [3141270415](https://gitlab.com/group/project/-/pipelines/3141270415) failed.')],
    }
    await renderApp({ sessions: [run], forgeRefs: [{ ...PIPELINE, finishedAt: null, durationS: 600 }] })
    await userEvent.click(sidebarSession('Pipeline no finish'))
    await until(() => [...document.querySelectorAll('.markdown a[href]')].some((a) => a.textContent === '3141270415'))
    await hover(linkTo('3141270415'))
    await until(() => (card()?.querySelector('[data-testid="reference-card-failed"]') ?? null) !== null)
    const c = must(card())
    expect(c.textContent).toContain('Took10m')
    expect(c.textContent).not.toContain('Running for')
  })
})

describe('the hover card on an issue or merge request link', () => {
  it('rests on !2113 and shows its state, title, people, branch, pipeline and labels without opening the browser', async () => {
    const fake = await openChat()
    await hover(linkTo('!2113'))
    await until(() => (card()?.querySelector('[data-testid="reference-card-title"]') ?? null) !== null)
    const c = must(card())
    expect(c.textContent).toContain('Merge request !2113')
    expect(must(c.querySelector('[data-testid="reference-card-title"]')).textContent).toBe('Trim oversized state dump')
    expect(must(c.querySelector('[data-testid="reference-card-state"]')).textContent).toBe('Open')
    for (const text of ['LukeDerby', '3278-core-trim', 'dev/1.0.13', 'failed', 'release::1.0.13', '4 comments']) expect(c.textContent).toContain(text)
    expect(fake.callsTo('forgeRefDetails')).toEqual([['https://gitlab.com/group/project/-/merge_requests/2113']])
    expect(fake.callsTo('openTerminalLink')).toEqual([])
    // Visible, and inside the window.
    const r = c.getBoundingClientRect()
    expect(getComputedStyle(c).visibility).toBe('visible')
    expect(r.right).toBeLessThanOrEqual(window.innerWidth)
    expect(r.bottom).toBeLessThanOrEqual(window.innerHeight)
  })

  it('works on a link Claude wrote itself, and moves to the next link hovered', async () => {
    await openChat()
    await hover(linkTo('#3119'))
    await until(() => card()?.textContent?.includes('Report a failed state dump') === true)
    expect(must(card()?.querySelector('[data-testid="reference-card-state"]')).textContent).toBe('Closed')
    await hover(linkTo('!2113'))
    await until(() => card()?.textContent?.includes('Trim oversized state dump') === true)
  })

  it('says when the forge cannot be read, and goes when the pointer leaves or Escape is pressed', async () => {
    await openChat()
    await hover(linkTo('#404'))
    await until(() => (card()?.querySelector('[data-testid="reference-card-unavailable"]') ?? null) !== null)
    expect(must(card()).textContent).toContain('glab')
    await mouse.move(5, 5, 4)
    await until(() => card() === null)
    await hover(linkTo('#404'))
    await until(() => card() !== null)
    await userEvent.keyboard('{Escape}')
    await until(() => card() === null)
  })
})
