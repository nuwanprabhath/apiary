import { describe, it, expect } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ForgeRefDetails } from '@shared/domain/forgeRef'
import { REGENT_KIND, isResidentKindId, type ResidentOptionField } from '@shared/domain/residents'
import { kindOf, newResident, showDataKinds } from '../../src/main/residents/kinds'
import { renderApp } from './renderApp'
import { message as sessionMessage, type FakeApiary } from './fakeApiary'
import { message, withMrDesk, withRegent, withScout } from './residentFixtures'
import { mouse, sidebarSession, until } from './helpers'
import { must } from './must'

/**
 * One message, read in every place Apiary draws one. A reference links wherever Apiary knows which
 * project it belongs to, and every reference link, however it was made, has its copy button and
 * its hover card.
 */
const TEXT = 'Merged !1830; group/project!12 is upstream, and [!1744](https://gitlab.example.com/team/app/-/merge_requests/1744) is next.'
const PROJECT = 'https://gitlab.example.com/team/app'
const BARE: [string, string] = ['!1830', `${PROJECT}/-/merge_requests/1830`]
const QUALIFIED: [string, string] = ['group/project!12', 'https://gitlab.example.com/group/project/-/merge_requests/12']
const MARKDOWN: [string, string] = ['!1744', `${PROJECT}/-/merge_requests/1744`]

const mr = (iid: number): ForgeRefDetails => ({
  kind: 'mr', iid, title: `MR ${String(iid)}`, state: 'open', draft: false, author: 'nuwan', assignees: [], reviewers: [], labels: [], milestone: null,
  updatedAt: null, comments: 0, sourceBranch: null, targetBranch: null, pipeline: null, summary: '',
})
const MRS = [1830, 12, 1744].map(mr)
const GITLAB = { forge: 'gitlab', webUrl: PROJECT } as const
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00' }

/** The sessions' own repository is on the same GitLab, so Apiary knows that host everywhere. */
function knowsTheHost(fake: FakeApiary): void {
  must(fake.state.projects.find((p) => p.path === '/fixture/work-a')).webLocation = GITLAB
}

function withProject(fake: FakeApiary, id: string, project: string): void {
  fake.state.settings = {
    ...fake.state.settings,
    residents: fake.state.settings.residents.map((c) => (c.id === id ? { ...c, options: { ...c.options, project } } : c)),
  }
}

/** A user's own kind (`kind.json`), shown to the renderer as main shows a data kind, with one resident of it. */
function withUserKind(fake: FakeApiary, id: string, optionFields: ResidentOptionField[]): void {
  if (!isResidentKindId(id)) throw new Error(`bad kind id ${id}`)
  const regent = kindOf(REGENT_KIND)
  showDataKinds([{ ...regent, id, defaults: { ...regent.defaults, name: id }, digests: false, instantMatches: false, optionFields }])
  const config = { ...newResident(kindOf(id), new Set(fake.state.settings.residents.map((c) => c.id))), enabled: true, schedule: ALWAYS }
  fake.state.settings = { ...fake.state.settings, residents: [...fake.state.settings.residents, config] }
}

async function openResident(id: string, arrange: (fake: FakeApiary) => void): Promise<Element> {
  await renderApp({ forgeRefs: MRS }, (f) => {
    knowsTheHost(f)
    arrange(f)
    f.state.residentHistory.set(id, [message('assistant', TEXT)])
  })
  await until(() => document.querySelector(`[data-testid="resident-badge-${id}"]`) !== null)
  await userEvent.click(must(document.querySelector(`[data-testid="resident-badge-${id}"]`)))
  await until(() => document.querySelector('[data-testid="resident-popup"] .resident-msg-assistant .markdown') !== null)
  return must(document.querySelector('[data-testid="resident-popup"] .resident-msg-assistant .markdown'))
}

async function openSession(inRepo: boolean): Promise<Element> {
  const session = {
    sessionId: '00000000-0000-4000-8000-0000000000c1', title: 'Consistent refs', projectPath: inRepo ? '/fixture/work-a' : '/fixture/work-b', gitBranch: 'main',
    messages: [sessionMessage('u1', 'user', 'What next?'), sessionMessage('a1', 'assistant', TEXT)],
  }
  const other = { sessionId: '00000000-0000-4000-8000-0000000000c2', title: 'Elsewhere', projectPath: '/fixture/work-a', gitBranch: 'main' }
  await renderApp({ sessions: [session, other], forgeRefs: MRS }, (f) => {
    knowsTheHost(f)
    must(f.state.projects.find((p) => p.path === '/fixture/work-b')).notRepo = true
  })
  await userEvent.click(sidebarSession('Consistent refs'))
  await until(() => [...document.querySelectorAll('.markdown')].some((m) => m.textContent.includes('Merged')))
  return must([...document.querySelectorAll('.markdown')].find((m) => m.textContent.includes('Merged')))
}

const linksIn = (root: Element): Array<[string, string]> =>
  [...root.querySelectorAll<HTMLAnchorElement>('a[href]')].map((a) => [a.textContent, a.getAttribute('href') ?? ''])

async function hover(el: Element): Promise<void> {
  const r = el.getBoundingClientRect()
  await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
}

/** What the pointer would find at the link's centre, for a failure to say why no card opened. */
function whatIsUnder(a: Element): string {
  const r = a.getBoundingClientRect()
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
  const card = document.querySelector('[data-testid="reference-card"]')
  return `link connected=${String(a.isConnected)} at ${String(Math.round(r.x))},${String(Math.round(r.y))} ${String(Math.round(r.width))}x${String(Math.round(r.height))}; ` +
    `under it: ${hit === null ? 'nothing' : hit === a || a.contains(hit) ? 'the link' : hit.outerHTML.slice(0, 160)}; card: ${card === null ? 'none' : card.textContent.slice(0, 120)}`
}

/** Every link has the copy button for exactly its text, and hovering it opens its reference card. */
async function expectCopyAndCard(root: Element): Promise<void> {
  for (const a of root.querySelectorAll('a[href]')) {
    const copy = a.closest('.ref-link-wrap')?.querySelector('button[data-ref-copy]') ?? null
    expect(copy?.getAttribute('data-ref-copy'), `copy button of ${a.textContent}`).toBe(a.textContent)
    // Away first, so the link is hovered itself and not through another card: the last link's, or the
    // sidebar row's that the click left the pointer on, which a slow machine opens on the way here.
    await mouse.move(1, window.innerHeight - 1)
    await until(() => document.querySelector('.hover-card') === null)
    await hover(a)
    const want = `MR ${a.textContent.split('!')[1] ?? ''}`
    try {
      await expect.poll(() => document.querySelector('[data-testid="reference-card-title"]')?.textContent).toBe(want)
    } catch (e) {
      throw new Error(`no card titled ${want}: ${whatIsUnder(a)}`, { cause: e })
    }
  }
}

interface Place { name: string; open: () => Promise<Element>; links: Array<[string, string]> }

const PLACES: Place[] = [
  { name: 'a session in a GitLab repository', open: () => openSession(true), links: [BARE, QUALIFIED, MARKDOWN] },
  { name: 'a session in a folder that is no repository', open: () => openSession(false), links: [QUALIFIED, MARKDOWN] },
  {
    name: 'the MR desk', links: [BARE, QUALIFIED, MARKDOWN],
    open: () => openResident('mr-desk', (f) => { withMrDesk(f); withProject(f, 'mr-desk', PROJECT) }),
  },
  {
    name: 'Scout', links: [BARE, QUALIFIED, MARKDOWN],
    open: () => openResident('scout', (f) => { withScout(f); withProject(f, 'scout', PROJECT) }),
  },
  { name: 'Regent', links: [QUALIFIED, MARKDOWN], open: () => openResident('regent', (f) => { withRegent(f) }) },
  {
    name: 'a user\'s own kind', links: [QUALIFIED, MARKDOWN],
    open: () => openResident('notes', (f) => { withUserKind(f, 'notes', [{ key: 'topic', label: 'Topic', help: '', input: 'text', required: false }]) }),
  },
  {
    name: 'a user\'s own kind whose field names its project (linksReferences)', links: [BARE, QUALIFIED, MARKDOWN],
    open: () => openResident('tracker', (f) => {
      withUserKind(f, 'tracker', [{ key: 'repo', label: 'GitLab project', help: '', input: 'text', required: true, linksReferences: true }])
      f.state.settings = { ...f.state.settings, residents: f.state.settings.residents.map((c) => (c.id === 'tracker' ? { ...c, options: { repo: PROJECT } } : c)) }
    }),
  },
]

describe('reference links behave the same in every chat', () => {
  it.each(PLACES)('$name', async ({ open, links }) => {
    const root = await open()
    await expect.poll(() => linksIn(root)).toEqual(links)
    await expectCopyAndCard(root)
  })
})
