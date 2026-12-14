import { describe, it, expect } from 'vitest'
import { parseForgeRefUrl } from '@shared/domain/forgeRef'
import { ForgeRefDetailsCache, forgeCommand, parseGitHub, parseGitHubRun, parseGitLab, parseGitLabPipeline, summaryOf } from '../../src/main/git/forgeRefDetails'

describe('parseForgeRefUrl', () => {
  it('reads GitLab issues and merge requests, subgroups and comment anchors included', () => {
    expect(parseForgeRefUrl('https://gitlab.com/ternandsparrow/paratoo-fdcp/-/issues/3119'))
      .toEqual({ forge: 'gitlab', host: 'gitlab.com', project: 'ternandsparrow/paratoo-fdcp', kind: 'issue', iid: 3119 })
    expect(parseForgeRefUrl('https://git.example.org/a/b/c/-/merge_requests/12#note_5'))
      .toEqual({ forge: 'gitlab', host: 'git.example.org', project: 'a/b/c', kind: 'mr', iid: 12 })
  })

  it('reads GitHub issues and pull requests', () => {
    expect(parseForgeRefUrl('https://github.com/o/r/pull/7')).toEqual({ forge: 'github', host: 'github.com', project: 'o/r', kind: 'mr', iid: 7 })
    expect(parseForgeRefUrl('https://github.com/o/r/issues/8')?.kind).toBe('issue')
  })

  it('reads a GitLab work item page (how Scout links tickets) as the issue of that number, but not a group\'s', () => {
    expect(parseForgeRefUrl('https://gitlab.com/ternandsparrow/paratoo-fdcp/-/work_items/2744'))
      .toEqual({ forge: 'gitlab', host: 'gitlab.com', project: 'ternandsparrow/paratoo-fdcp', kind: 'issue', iid: 2744 })
    expect(parseForgeRefUrl('https://gitlab.com/groups/ternandsparrow/-/work_items/12')).toBeNull()
  })

  it('reads pipelines and Actions runs, whose ids pass a billion, and a pipeline tab as the same pipeline', () => {
    expect(parseForgeRefUrl('https://gitlab.com/ternandsparrow/paratoo-fdcp/-/pipelines/3141270415'))
      .toEqual({ forge: 'gitlab', host: 'gitlab.com', project: 'ternandsparrow/paratoo-fdcp', kind: 'pipeline', iid: 3141270415 })
    expect(parseForgeRefUrl('https://gitlab.com/g/p/-/pipelines/3141270415/failures')?.iid).toBe(3141270415)
    expect(parseForgeRefUrl('https://github.com/o/r/actions/runs/19873640512'))
      .toEqual({ forge: 'github', host: 'github.com', project: 'o/r', kind: 'pipeline', iid: 19873640512 })
  })

  it('is null for anything else', () => {
    for (const url of [
      'https://gitlab.com/g/p/-/issues', 'https://gitlab.com/g/p/-/jobs/5', 'https://gitlab.com/g/p/-/issues/0',
      'https://gitlab.com/g/p/-/pipelines/5/nope', 'https://gitlab.com/g/p/-/issues/3141270415', 'https://github.com/o/r/actions/runs',
      'file:///g/p/-/issues/1', 'https://example.com/o/r/issues/1', 'https://gitlab.com/-/issues/1', 'not a url',
      'https://gitlab.com/g/p%20x/-/issues/1',
    ]) expect({ url, ref: parseForgeRefUrl(url) }).toEqual({ url, ref: null })
  })
})

const ISSUE = { forge: 'gitlab', host: 'gitlab.com', project: 'g/p', kind: 'issue', iid: 3119 } as const
const MR = { ...ISSUE, kind: 'mr', iid: 2113 } as const

describe('reading what the forge answers', () => {
  it('a GitLab merge request: state, people, branches and its pipeline', () => {
    const d = parseGitLab(MR, JSON.stringify({
      title: 'Trim oversized state dump', state: 'opened', draft: true, author: { username: 'nuwan' },
      assignees: [{ username: 'nuwan' }], reviewers: [{ username: 'LukeDerby' }], labels: ['release::1.0.13'],
      milestone: { title: '1.0.13' }, updated_at: '2026-12-01T03:00:00Z', user_notes_count: 4,
      source_branch: '3278-core-trim', target_branch: 'dev/1.0.13', head_pipeline: { status: 'failed' },
      description: '## Why\n\nThe dump <!-- hidden --> is **too big**. ![shot](a.png) See [the ticket](https://x).',
    }))
    expect(d).toEqual({
      kind: 'mr', iid: 2113, title: 'Trim oversized state dump', state: 'open', draft: true, author: 'nuwan',
      assignees: ['nuwan'], reviewers: ['LukeDerby'], labels: ['release::1.0.13'], milestone: '1.0.13',
      updatedAt: Date.parse('2026-12-01T03:00:00Z'), comments: 4, sourceBranch: '3278-core-trim',
      targetBranch: 'dev/1.0.13', pipeline: 'failed', summary: 'Why The dump is too big. See the ticket.',
    })
  })

  it('a GitHub issue answered for a merged pull request is a merged request', () => {
    const d = parseGitHub({ ...ISSUE, forge: 'github', host: 'github.com' }, JSON.stringify({
      title: 'Fix', state: 'closed', user: { login: 'a' }, labels: [{ name: 'bug' }], comments: 2,
      pull_request: { merged_at: '2026-11-30T00:00:00Z' }, body: null,
    }))
    expect(d).toMatchObject({ kind: 'mr', state: 'merged', author: 'a', labels: ['bug'], comments: 2, summary: '' })
  })

  it('a long description is cut to one short line', () => {
    expect(summaryOf('word '.repeat(200)).length).toBeLessThanOrEqual(280)
  })

  it('asks glab with the host and the project encoded, and gh by repository', () => {
    expect(forgeCommand(MR)).toEqual({ bin: 'glab', args: ['api', '--hostname', 'gitlab.com', 'projects/g%2Fp/merge_requests/2113'] })
    expect(forgeCommand({ forge: 'github', host: 'github.com', project: 'o/r', kind: 'issue', iid: 3 }))
      .toEqual({ bin: 'gh', args: ['api', '--hostname', 'github.com', 'repos/o/r/issues/3'] })
  })
})

const PIPELINE = { ...ISSUE, kind: 'pipeline', iid: 3141270415 } as const

describe('reading a pipeline', () => {
  // Field names as glab 1.x printed them for paratoo-fdcp's pipeline 3141270415 (2026-12-03).
  const GITLAB_RUN = JSON.stringify({
    id: 3141270415, status: 'failed', ref: 'refs/merge-requests/1831/head', sha: '5188f0a8812c4e', source: 'merge_request_event',
    name: 'build+unit @perentie-runner', user: { username: 'nuwan' }, created_at: '2026-12-02T01:00:00Z',
    finished_at: '2026-12-02T01:34:12Z', duration: 2052,
  })
  const GITLAB_JOBS = JSON.stringify([
    { name: 'core-unit', stage: 'test', status: 'success', allow_failure: false },
    { name: 'webapp-unit-test', stage: 'test', status: 'failed', allow_failure: false },
    { name: 'lint-docs', stage: 'lint', status: 'failed', allow_failure: true },
    { name: 'filter 1/2', stage: 'test', status: 'success', allow_failure: false },
  ])

  it('says how a GitLab pipeline went, the merge request it ran for, and which jobs failed', () => {
    expect(parseGitLabPipeline(PIPELINE, GITLAB_RUN, GITLAB_JOBS)).toEqual({
      kind: 'pipeline', id: 3141270415, status: 'failed', name: 'build+unit @perentie-runner', ref: null, sha: '5188f0a8812c4e', mr: 1831,
      source: 'merge_request_event', user: 'nuwan', createdAt: Date.parse('2026-12-02T01:00:00Z'), finishedAt: Date.parse('2026-12-02T01:34:12Z'),
      durationS: 2052,
      jobs: {
        counts: [{ status: 'success', count: 2 }, { status: 'failed', count: 2 }],
        failed: [{ name: 'webapp-unit-test', stage: 'test', allowFailure: false }, { name: 'lint-docs', stage: 'lint', allowFailure: true }],
        running: [],
      },
    })
    // A branch pipeline keeps its branch; unread jobs leave the rest.
    expect(parseGitLabPipeline(PIPELINE, JSON.stringify({ status: 'running', ref: 'dev/1.0.13' }), null)).toMatchObject({ ref: 'dev/1.0.13', mr: null, jobs: null })
  })

  it('maps a GitHub run onto the same words', () => {
    const run = JSON.stringify({
      id: 7, name: 'CI', display_title: 'fix(exec): find glab', status: 'completed', conclusion: 'failure', head_branch: 'main', head_sha: 'abc',
      event: 'push', triggering_actor: { login: 'nuwan' }, created_at: '2026-12-02T01:00:00Z', run_started_at: '2026-12-02T01:00:00Z',
      updated_at: '2026-12-02T01:10:00Z', pull_requests: [{ number: 41 }],
    })
    const jobs = JSON.stringify({ jobs: [{ name: 'verify', status: 'completed', conclusion: 'failure' }, { name: 'build', status: 'in_progress', conclusion: null }] })
    expect(parseGitHubRun({ ...PIPELINE, forge: 'github', host: 'github.com' }, run, jobs)).toMatchObject({
      status: 'failed', name: 'CI: fix(exec): find glab', ref: 'main', mr: 41, user: 'nuwan', durationS: 600,
      jobs: { failed: [{ name: 'verify', stage: null, allowFailure: false }], running: ['build'] },
    })
  })

  it('reads the jobs with a second call, and still answers when that one fails', async () => {
    expect(forgeCommand(PIPELINE)).toEqual({
      bin: 'glab',
      args: ['api', '--hostname', 'gitlab.com', 'projects/g%2Fp/pipelines/3141270415'],
      jobs: ['api', '--hostname', 'gitlab.com', 'projects/g%2Fp/pipelines/3141270415/jobs?per_page=100'],
    })
    const cache = new ForgeRefDetailsCache({
      exec: async (_file, args) => {
        if (args.at(-1)?.includes('/jobs') === true) throw new Error('403 Forbidden')
        return GITLAB_RUN
      },
    })
    expect(await cache.details(PIPELINE)).toMatchObject({ status: 'failed', mr: 1831, jobs: null })
  })
})

describe('ForgeRefDetailsCache', () => {
  it('asks once for a burst, keeps the answer a minute, and remembers a missing tool', async () => {
    let now = 0
    const calls: string[][] = []
    const cache = new ForgeRefDetailsCache({
      now: () => now,
      exec: async (_file, args) => { calls.push(args); return JSON.stringify({ title: 'T', state: 'opened' }) },
    })
    await Promise.all([cache.details(ISSUE), cache.details(ISSUE)])
    now = 59_000
    expect(await cache.details(ISSUE)).toMatchObject({ title: 'T' })
    expect(calls).toHaveLength(1)
    now = 61_000
    await cache.details(ISSUE)
    expect(calls).toHaveLength(2)

    const gone = new ForgeRefDetailsCache({ exec: async () => { throw Object.assign(new Error('spawn glab ENOENT'), { code: 'ENOENT' }) } })
    expect(await gone.details(ISSUE)).toBeNull()
    expect(await gone.details(MR)).toBeNull()
  })
})
