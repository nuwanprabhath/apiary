import { describe, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { terminalRef } from '@shared/domain/ids'
import { git, initRepo } from '../fixtures/gitRepo'
import { GitService } from '../../src/main/git/gitService'
import type { BranchOps } from '../../src/main/git/branchOps'
import { MrStatusCache } from '../../src/main/git/mrStatusCache'
import { ForgeRefDetailsCache } from '../../src/main/git/forgeRefDetails'
import { defaultExec, type RemoteExec } from '../../src/main/plugins/remote'
import type { SessionResolver } from '../../src/main/sessions/sessionResolver'
import type { StoredSession } from '../../src/main/store/sessionStore'

function serviceIn(cwd: string, exec: RemoteExec, filePath = join(cwd, 'no-session-file.jsonl')): GitService {
  return new GitService({
    resolver: {
      resolveShellCwd: () => cwd,
      requireSession: () => ({ cwd, filePath }) as Partial<StoredSession> as StoredSession,
    } as Partial<SessionResolver> as SessionResolver,
    branchOps: {} as BranchOps,
    mrStatus: new MrStatusCache({ exec: async () => { throw new Error('no glab in this test') } }),
    forgeRefs: new ForgeRefDetailsCache({ exec: async () => { throw new Error('no glab in this test') } }),
    refreshProject: async () => {},
    startSessionIn: async () => { throw new Error('not used in this test') },
    remoteExec: exec,
  })
}

const SESSION = terminalRef('session-1', false)

describe('repoWebLocation on a real repository', () => {
  it('reads origin as a GitLab page, answers from its cache, and reads again when the remote changes', async () => {
    const repo = initRepo(realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-'))))
    git(repo, 'remote', 'add', 'origin', 'git@gitlab.com:group/project.git')
    let calls = 0
    const svc = serviceIn(repo, async (file, args, cwd) => { calls++; return defaultExec(file, args, cwd) })

    expect(await svc.repoWebLocation(SESSION)).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' })
    const first = calls
    expect(await svc.repoWebLocation(SESSION)).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' })
    expect(calls).toBe(first)

    git(repo, 'remote', 'set-url', 'origin', 'https://github.com/owner/repo.git')
    await expect.poll(() => svc.repoWebLocation(SESSION)).toEqual({ forge: 'github', webUrl: 'https://github.com/owner/repo' })
  })

  it('is null for a repository with no remote, and outside one', async () => {
    const repo = initRepo(realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-'))))
    expect(await serviceIn(repo, defaultExec).repoWebLocation(SESSION)).toBeNull()
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-plain-')))
    expect(await serviceIn(plain, defaultExec).repoWebLocation(SESSION)).toBeNull()
  })
})

/** A session file whose assistant turns link merge requests and a pipeline in `group/app` and once in `other/lib`. */
function sessionFile(dir: string): string {
  const file = join(dir, 'session.jsonl')
  const turn = (text: string): string => `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })}\n`
  writeFileSync(file, [
    turn('See https://gitlab.com/group/app/-/merge_requests/1880 and https://gitlab.com/group/app/-/pipelines/3172405588.'),
    turn('Also https://gitlab.com/other/lib/-/issues/4'),
    turn('Rebased https://gitlab.com/group/app/-/merge_requests/1882'),
  ].join(''))
  return file
}

describe('repoWebLocation for a session whose folder has no repository', () => {
  it('uses the project its own file links to most, when the folder is no repository', async () => {
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-plain-')))
    const svc = serviceIn(plain, defaultExec, sessionFile(plain))
    expect(await svc.repoWebLocation(SESSION)).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/group/app' })
  })

  it('uses it when the folder has been deleted, and reads the file again once it grows', async () => {
    const files = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-files-')))
    const gone = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-gone-')))
    rmSync(gone, { recursive: true })
    const file = sessionFile(files)
    const svc = serviceIn(gone, defaultExec, file)
    expect(await svc.repoWebLocation(SESSION)).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/group/app' })

    const moved = 'https://github.com/owner/repo/pull/7 '.repeat(5)
    appendFileSync(file, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: moved }] } })}\n`)
    expect(await svc.repoWebLocation(SESSION)).toEqual({ forge: 'github', webUrl: 'https://github.com/owner/repo' })
  })

  it('keeps the folder\'s own remote over what the file links to', async () => {
    const repo = initRepo(realpathSync(mkdtempSync(join(tmpdir(), 'apiary-weblocation-'))))
    git(repo, 'remote', 'add', 'origin', 'git@gitlab.com:mine/project.git')
    const svc = serviceIn(repo, defaultExec, sessionFile(repo))
    expect(await svc.repoWebLocation(SESSION)).toEqual({ forge: 'gitlab', webUrl: 'https://gitlab.com/mine/project' })
  })
})
