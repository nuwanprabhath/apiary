import { terminalRef } from '@shared/domain/ids'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Only the pure helper is replaced; the operations are a fake `BranchOps` passed to the service.
vi.mock('../../src/main/git/branchOps', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isWorktreeConflict: vi.fn(() => false),
}))
vi.mock('../../src/main/plugins/remote', () => ({
  resolveRemote: vi.fn(async () => null),
  originUrl: vi.fn(async () => null),
  defaultExec: vi.fn(async () => ''),
}))

import { isWorktreeConflict, type BranchOps } from '../../src/main/git/branchOps'
import { MrStatusCache } from '../../src/main/git/mrStatusCache'
import { ForgeRefDetailsCache } from '../../src/main/git/forgeRefDetails'
import { GitService } from '../../src/main/git/gitService'
import { SessionResolver } from '../../src/main/sessions/sessionResolver'
import type { SessionStore } from '../../src/main/store/sessionStore'
import type { PtyManager } from '../../src/main/pty/ptyManager'

const branchOps = {
  status: vi.fn(), listRefs: vi.fn(), checkoutBranch: vi.fn(), worktreeForBranch: vi.fn(), pull: vi.fn(),
  checkoutRemote: vi.fn(), checkoutDetached: vi.fn(), createBranch: vi.fn(), updateBranch: vi.fn(),
  pullFastForward: vi.fn(), listWorktrees: vi.fn(), listBranchNames: vi.fn(), addWorktree: vi.fn<() => Promise<void>>(), push: vi.fn(), merge: vi.fn(), fetch: vi.fn(),
}

/** A resolver whose `resolveShellCwd`/`requireFolder` always answer with a real, existing
 *  directory — GitService itself does no filesystem checks, so the resolver only needs to hand
 *  back a stable cwd. */
function fakeResolver(cwd: string): SessionResolver {
  const store = { getSession: () => null, getProject: () => ({ path: cwd }), isRepoRootOfWorktree: () => false } as unknown as SessionStore
  const pty = { getCwd: () => cwd } as unknown as PtyManager
  return new SessionResolver({ store, pty })
}

describe('GitService', () => {
  let cwd: string
  let resolver: SessionResolver
  let git: GitService

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'apiary-gitservice-'))
    resolver = fakeResolver(cwd)
    git = new GitService({
      resolver,
      branchOps: branchOps as unknown as BranchOps,
      mrStatus: new MrStatusCache({ exec: async () => { throw new Error('no glab in this test') } }),
      forgeRefs: new ForgeRefDetailsCache({ exec: async () => { throw new Error('no glab in this test') } }),
      refreshProject: async () => {},
      startSessionIn: async () => { throw new Error('not used in this test') },
    })
    vi.clearAllMocks()
  })

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true })
  })

  it('status() records the branch for lastBranchFor()', async () => {
    vi.mocked(branchOps.status).mockResolvedValue({ branch: 'main', ahead: 0, behind: 0, dirty: false })
    await git.status(terminalRef('s1', true))
    expect(git.lastBranchFor(cwd)).toBe('main')
  })

  it('status() records a null branch when the folder is not a repo', async () => {
    vi.mocked(branchOps.status).mockResolvedValue(null)
    await git.status(terminalRef('s1', true))
    expect(git.lastBranchFor(cwd)).toBeNull()
  })

  it('status() asked twice at once for one folder runs git once, and asks again after it settles', async () => {
    vi.mocked(branchOps.status).mockResolvedValue({ branch: 'main', ahead: 0, behind: 0, dirty: false })
    const [a, b] = await Promise.all([git.status(terminalRef('s1', true)), git.status(terminalRef('s2', true))])
    expect(a).toEqual(b)
    expect(branchOps.status).toHaveBeenCalledTimes(1)
    await git.status(terminalRef('s1', true))
    expect(branchOps.status).toHaveBeenCalledTimes(2)
  })

  it('status() that failed is not remembered', async () => {
    vi.mocked(branchOps.status).mockRejectedValueOnce(new Error('boom'))
    await expect(git.status(terminalRef('s1', true))).rejects.toThrow('boom')
    vi.mocked(branchOps.status).mockResolvedValue(null)
    await expect(git.status(terminalRef('s1', true))).resolves.toBeNull()
  })

  it('lastBranchFor() is null for a folder never checked', () => {
    expect(git.lastBranchFor('/never/asked')).toBeNull()
  })

  it('checkoutBranch() returns ok on success', async () => {
    vi.mocked(branchOps.checkoutBranch).mockResolvedValue(undefined)
    await expect(git.checkoutBranch(terminalRef('s1', true), 'feature')).resolves.toEqual({ ok: true })
  })

  it('checkoutBranch() reports a worktree conflict as an outcome, not a throw', async () => {
    vi.mocked(branchOps.checkoutBranch).mockRejectedValue(new Error("branch 'feature' is checked out elsewhere"))
    vi.mocked(isWorktreeConflict).mockReturnValue(true)
    vi.mocked(branchOps.worktreeForBranch).mockResolvedValue('/other/worktree')
    vi.mocked(branchOps.listWorktrees).mockResolvedValue([
      { path: cwd, branch: 'main' }, { path: '/other/worktree', branch: 'feature' }, { path: '/third', branch: 'release' },
    ])
    const entry = (name: string) => ({ name, relativeDate: '', author: '', shortSha: '', subject: '' })
    vi.mocked(branchOps.listRefs).mockResolvedValue({
      current: 'main', local: ['dev', 'main', 'feature', 'release', 'old'].map(entry), remote: [], tags: [],
    })
    const result = await git.checkoutBranch(terminalRef('s1', true), 'feature')
    // What the other worktree could move to: this folder's own branch (a swap), then every branch
    // checked out nowhere.
    expect(result).toEqual({
      ok: false,
      conflict: { branch: 'feature', worktreePath: '/other/worktree', label: 'worktree', current: 'main', choices: ['main', 'dev', 'old'] },
    })
  })

  it('checkoutBranch() rethrows a non-conflict failure', async () => {
    vi.mocked(branchOps.checkoutBranch).mockRejectedValue(new Error('boom'))
    vi.mocked(isWorktreeConflict).mockReturnValue(false)
    await expect(git.checkoutBranch(terminalRef('s1', true), 'feature')).rejects.toThrow('boom')
  })

  it('mrRefStatus() maps every iid to null when there is no GitLab remote', async () => {
    const out = await git.mrRefStatus(terminalRef('s1', true), [1, 2])
    expect(out).toEqual({ 1: null, 2: null })
  })

  it('requireWorktreeFor() throws when git reports no worktree for the branch', async () => {
    vi.mocked(branchOps.worktreeForBranch).mockResolvedValue(null)
    await expect(git.requireWorktreeFor(terminalRef('s1', true), 'feature'))
      .rejects.toThrow('feature is no longer checked out in a worktree of this repository')
  })

  it('listWorktrees() remembers each returned worktree on the resolver', async () => {
    const otherDir = mkdtempSync(join(tmpdir(), 'apiary-gitservice-wt-'))
    vi.mocked(branchOps.listWorktrees).mockResolvedValue([{ path: otherDir, branch: 'b' }])
    const result = await git.listWorktrees(cwd)
    expect(result.map((w) => w.path)).toEqual([otherDir])
    expect(resolver.isKnownWorktree(otherDir)).toBe(true)
    rmSync(otherDir, { recursive: true, force: true })
  })

  describe('createWorktree when `git worktree add` fails', () => {
    const request = { name: 'ticket-1', branch: { kind: 'new' as const, branch: 'ticket-1' } }
    const target = (): string => join(`${cwd}.worktrees`, 'ticket-1')

    /** git fails; `made` says whether the folder is there, `listed` whether git lists it. */
    function failing({ made, listed }: { made: boolean; listed: boolean }): void {
      const main = { path: cwd, branch: 'main' }
      vi.mocked(branchOps.listBranchNames).mockResolvedValue({ local: ['main'], remote: [] })
      vi.mocked(branchOps.listWorktrees).mockResolvedValue([main])
      vi.mocked(branchOps.addWorktree).mockImplementation(async () => {
        if (made) mkdirSync(target(), { recursive: true })
        if (listed) vi.mocked(branchOps.listWorktrees).mockResolvedValue([main, { path: target(), branch: 'ticket-1' }])
        throw new Error('timed out after 600 s')
      })
    }

    afterEach(() => { rmSync(`${cwd}.worktrees`, { recursive: true, force: true }) })

    it('succeeds when the worktree was made all the same', async () => {
      failing({ made: true, listed: true })
      await expect(git.createWorktree(cwd, request)).resolves.toBe(target())
    })

    it('reports the failure when git does not list it', async () => {
      failing({ made: true, listed: false })
      await expect(git.createWorktree(cwd, request)).rejects.toThrow('timed out after 600 s')
    })

    it('reports the failure when git lists a folder that is gone', async () => {
      failing({ made: false, listed: true })
      await expect(git.createWorktree(cwd, request)).rejects.toThrow('timed out after 600 s')
    })
  })
})
