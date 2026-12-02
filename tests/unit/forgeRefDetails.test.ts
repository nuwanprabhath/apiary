import { describe, it, expect } from 'vitest'
import { parseForgeRefUrl } from '@shared/domain/forgeRef'
import { ForgeRefDetailsCache, forgeCommand, parseGitHub, parseGitLab, summaryOf } from '../../src/main/git/forgeRefDetails'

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

  it('is null for anything else', () => {
    for (const url of [
      'https://gitlab.com/g/p/-/issues', 'https://gitlab.com/g/p/-/pipelines/5', 'https://gitlab.com/g/p/-/issues/0',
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
    expect((await cache.details(ISSUE))?.title).toBe('T')
    expect(calls).toHaveLength(1)
    now = 61_000
    await cache.details(ISSUE)
    expect(calls).toHaveLength(2)

    const gone = new ForgeRefDetailsCache({ exec: async () => { throw Object.assign(new Error('spawn glab ENOENT'), { code: 'ENOENT' }) } })
    expect(await gone.details(ISSUE)).toBeNull()
    expect(await gone.details(MR)).toBeNull()
  })
})
