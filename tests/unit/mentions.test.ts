import { describe, expect, it } from 'vitest'
import { findMentions, type MentionContext } from '@shared/mentions/kinds'
import { commonForgeHost, parseRepoWebLocation } from '@shared/mentions/repoWebLocation'
import { gitlabProjectWebLocation } from '@shared/mentions/gitlabProject'
import { mostMentionedRepo } from '@shared/mentions/mentionedRepo'

const GITLAB: MentionContext = { repo: { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }, files: false }
const GITHUB: MentionContext = { repo: { forge: 'github', webUrl: 'https://github.com/owner/repo' }, files: false }
const NONE: MentionContext = { repo: null, files: false }
/** No project, but the GitLab whose projects Apiary's sessions are in. */
const HOST_ONLY: MentionContext = { repo: null, host: { forge: 'gitlab', webUrl: 'https://gitlab.example.com' }, files: false }

const links = (text: string, context: MentionContext): Array<[string, string]> =>
  findMentions(text, context).flatMap((m) => (m.target.kind === 'link' ? [[m.text, m.target.href] as [string, string]] : []))

describe('remote URLs as a repository web page', () => {
  it.each([
    ['git@gitlab.com:group/project.git', 'gitlab', 'https://gitlab.com/group/project'],
    ['https://gitlab.com/group/sub/project.git', 'gitlab', 'https://gitlab.com/group/sub/project'],
    ['ssh://git@gitlab.example.org:2222/team/app', 'gitlab', 'https://gitlab.example.org/team/app'],
    ['git@github.com:owner/repo.git', 'github', 'https://github.com/owner/repo'],
    ['https://github.com/owner/repo', 'github', 'https://github.com/owner/repo'],
    ['git@git.corp.example:a/b/c.git', 'gitlab', 'https://git.corp.example/a/b/c'],
  ])('%s is %s at %s', (remote, forge, webUrl) => {
    expect(parseRepoWebLocation(remote)).toEqual({ forge, webUrl })
  })

  it.each(['https://bitbucket.org/team/repo.git', '/tmp/origin.git', '../origin', 'file:///tmp/origin', '', 'git@gitlab.com:project'])(
    'knows no page for %j', (remote) => { expect(parseRepoWebLocation(remote)).toBeNull() },
  )

  it('reads the MR desk project as a GitLab page, gitlab.com when no host is given', () => {
    expect(gitlabProjectWebLocation('group/project')).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' })
    expect(gitlabProjectWebLocation('https://gl.example.com/a/b/-/issues')).toEqual({ forge: 'gitlab', webUrl: 'https://gl.example.com/a/b' })
    expect(gitlabProjectWebLocation('nonsense')).toBeNull()
  })
})

describe('reference mentions', () => {
  it('links issues and merge requests in a GitLab project', () => {
    expect(links('Add it to dev under #3202. Port !1713 plus that.', GITLAB)).toEqual([
      ['#3202', 'https://gitlab.com/group/project/-/issues/3202'],
      ['!1713', 'https://gitlab.com/group/project/-/merge_requests/1713'],
    ])
  })

  it('links another project on the same host, preferring the longer match', () => {
    expect(links('see other/thing!12 and other/thing#5', GITLAB)).toEqual([
      ['other/thing!12', 'https://gitlab.com/other/thing/-/merge_requests/12'],
      ['other/thing#5', 'https://gitlab.com/other/thing/-/issues/5'],
    ])
  })

  it('links GitHub refs to /issues/N, and owner/repo#N; never a !N', () => {
    expect(links('fixes #42 and acme/tools#7, not !3', GITHUB)).toEqual([
      ['#42', 'https://github.com/owner/repo/issues/42'],
      ['acme/tools#7', 'https://github.com/acme/tools/issues/7'],
    ])
    expect(links('a/b/c#7', GITHUB)).toEqual([])
  })

  it.each([
    ['inside a word', 'abc#12 x!34'],
    ['a heading anchor', 'see #install and #step-2'],
    ['a colour', 'color: #123456 and #fff and #a1b2c3'],
    ['a URL', 'https://gitlab.com/g/p/-/issues/12#note_3 and https://x.io/?q=!12 and https://x.io/#12'],
    ['a path', 'src/#12/a and ./#3'],
    ['glued after', '#12abc and !34-x and #5.x'],
  ])('refuses a reference %s', (_why, text) => {
    expect(links(text, GITLAB)).toEqual([])
  })

  it('links nothing without a repository', () => {
    expect(links('#12 and !34', NONE)).toEqual([])
  })

  it('links project-qualified references on a known host with no project, never a bare one', () => {
    expect(links('see team/app!12, team/app#5, !34, #7 and pipeline 3172405588', HOST_ONLY)).toEqual([
      ['team/app!12', 'https://gitlab.example.com/team/app/-/merge_requests/12'],
      ['team/app#5', 'https://gitlab.example.com/team/app/-/issues/5'],
    ])
  })

  it('reads the project, not the host, where it knows both', () => {
    expect(links('!34 and team/app!12', { ...HOST_ONLY, repo: GITLAB.repo })).toEqual([
      ['!34', 'https://gitlab.com/group/project/-/merge_requests/34'],
      ['team/app!12', 'https://gitlab.com/team/app/-/merge_requests/12'],
    ])
  })

  it('keeps file mentions as files, only when files can be opened', () => {
    expect(findMentions('open src/app.ts and #3', { ...GITLAB, files: true }).map((m) => [m.kind, m.text])).toEqual([
      ['file', 'src/app.ts'], ['gitlab-issue', '#3'],
    ])
    expect(findMentions('open src/app.ts', GITLAB)).toEqual([])
  })
})

describe('the GitLab host Apiary\'s repositories share', () => {
  const at = (webUrl: string, forge: 'gitlab' | 'github' = 'gitlab') => ({ forge, webUrl })

  it('is the origin most of them are on, GitHub ones aside', () => {
    expect(commonForgeHost([
      at('https://gitlab.com/a/b'), at('https://gl.corp.example/x/y'), at('https://gl.corp.example/x/z'),
      at('https://github.com/o/r', 'github'), at('https://github.com/o/s', 'github'),
    ], 'gitlab')).toEqual({ forge: 'gitlab', webUrl: 'https://gl.corp.example' })
  })

  it('breaks a tie by name, and is null with no repository on that forge', () => {
    expect(commonForgeHost([at('https://gl.b.example/x/y'), at('https://gl.a.example/x/y')], 'gitlab')?.webUrl).toBe('https://gl.a.example')
    expect(commonForgeHost([at('https://github.com/o/r', 'github')], 'gitlab')).toBeNull()
  })
})

describe('pipeline ids', () => {
  const P = 'https://gitlab.com/group/project/-/pipelines/'
  it('links a long number the sentence calls a pipeline, in a GitLab project only', () => {
    expect(links("It's waiting only on MR pipeline 3172405588.", GITLAB)).toEqual([['3172405588', `${P}3172405588`]])
    expect(links('!1882 is waiting on pipeline #3172383920 before review', GITLAB)).toEqual([
      ['!1882', 'https://gitlab.com/group/project/-/merge_requests/1882'],
      ['#3172383920', `${P}3172383920`],
    ])
    expect(links('the old pipeline (3172405588) and pipelines 3172495094 and 3172482588', GITLAB).map(([t]) => t))
      .toEqual(['3172405588', '3172495094', '3172482588'])
    expect(links('pipeline 3172405588', GITHUB)).toEqual([])
    expect(links('pipeline 3172405588', NONE)).toEqual([])
  })

  it('leaves numbers that are not pipeline ids alone', () => {
    expect(links('pipeline 2 of 3 passed', GITLAB)).toEqual([])
    expect(links('Pipeline done. Took 3172405588 ms', GITLAB)).toEqual([])
    expect(links('3172405588 rows, no pipeline', GITLAB)).toEqual([])
    expect(links('see https://gitlab.com/group/project/-/pipelines/3172405588 for the pipeline', GITLAB)).toEqual([])
  })
})

describe('the repository a session links to most', () => {
  it('counts issue, merge request and pipeline URLs per project and picks the most linked', () => {
    const text = [
      'https://gitlab.com/ternandsparrow/paratoo-fdcp/-/merge_requests/1880',
      'https://gitlab.com/ternandsparrow/paratoo-fdcp/-/pipelines/3172405588/failures',
      '"https://github.com/owner/repo/pull/3"',
      'https://gitlab.com/ternandsparrow/paratoo-fdcp/-/issues/12)',
    ].join(' ')
    expect(mostMentionedRepo(text)).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/ternandsparrow/paratoo-fdcp' })
  })

  it('is null for text that links no issue, merge request or pipeline', () => {
    expect(mostMentionedRepo('https://example.com/docs and https://gitlab.com/group/project')).toBeNull()
  })
})
