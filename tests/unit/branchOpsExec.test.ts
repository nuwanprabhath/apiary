import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initRepo } from '../fixtures/gitRepo'
import { BranchOps, createBranchExec } from '../../src/main/git/branchOps'
import { gitTimeoutMs } from '../../src/main/git/gitLimits'
import type { ExecFn } from '../../src/main/exec/run'

/**
 * MAIN-23: `BranchOps` runs `git` through the shared `exec/run.ts` wrapper it is given. This pins
 * the two things that must not change: a failure still throws (never swallowed to null — that is
 * `WorktreeResolver`'s contract, not this one's), and every call still counts as a spawn.
 * `tests/integration/branchOps.test.ts` (real git) covers the actual git semantics; this covers
 * only the wrapper seam, with a fake `ExecFn` and an instance of its own — no module state to reset.
 */
describe('BranchOps exec wrapper (MAIN-23)', () => {
  const failing = (message: string): ExecFn => async () => { throw new Error(message) }

  it('propagates a rejection from the injected exec unchanged', async () => {
    const ops = new BranchOps({ exec: failing('normalised failure text') })
    await expect(ops.fetch('/some/repo')).rejects.toThrow('normalised failure text')
  })

  it('counts a spawn even when the exec ultimately fails', async () => {
    const ops = new BranchOps({ exec: failing('boom') })
    await ops.fetch('/some/repo').catch(() => {})
    expect(ops.spawnCount()).toBe(1)
  })

  it('calls the injected exec with "git" and the expected args and cwd', async () => {
    let seen: { file: string; args: string[]; cwd: string } | undefined
    const ops = new BranchOps({ exec: async (file, args, cwd) => { seen = { file, args, cwd }; return '' } })
    await ops.fetch('/some/repo')
    expect(seen).toEqual({ file: 'git', args: ['fetch', '--prune'], cwd: '/some/repo' })
  })

  it('two instances count separately', async () => {
    const a = new BranchOps({ exec: async () => '' })
    const b = new BranchOps({ exec: async () => '' })
    await a.fetch('/r')
    expect([a.spawnCount(), b.spawnCount()]).toEqual([1, 0])
  })
})

describe('how long git may run', () => {
  const limits = { readMs: 1, actionMs: 2 }

  it.each([
    [['push']], [['push', '-u', 'origin', 'HEAD']], [['pull', '--ff-only']], [['fetch', '--prune']],
    [['merge', '--no-edit', 'x']], [['checkout', 'x', '--']], [['worktree', 'add', '/t', 'x']],
    [['-C', '/repo', 'push']], [['-c', 'a.b=c', '-C', '/repo', 'worktree', 'add', '/t']],
    [['--git-dir', '/g', '--no-pager', 'fetch']], [['--work-tree=/w', 'pull']],
  ])('gives %j the limit of an action', (args) => {
    expect(gitTimeoutMs(args, limits)).toBe(2)
  })

  it.each([
    [['rev-parse', 'HEAD']], [['symbolic-ref', '-q', 'HEAD']], [['for-each-ref', 'refs/heads/push']],
    [['worktree', 'list', '--porcelain']], [['config', 'branch.merge.remote']], [['rev-list', '--count', 'a..b']],
    [['-C', 'push', 'rev-parse', 'HEAD']], [['-c', 'alias.x=push', 'status']], [['merge-base', 'a', 'b']], [[]],
  ])('keeps the polled limit for %j', (args) => {
    expect(gitTimeoutMs(args, limits)).toBe(1)
  })

  async function inRepo(run: (repo: string) => Promise<void>): Promise<void> {
    const repo = initRepo(mkdtempSync(join(tmpdir(), 'apiary-gitlimit-')))
    try { await run(repo) } finally { rmSync(repo, { recursive: true, force: true }) }
  }

  it('ends an action at the action limit, and says it timed out', async () => {
    await inRepo(async (repo) => {
      writeFileSync(join(repo, '.git/hooks/post-checkout'), '#!/bin/sh\nsleep 2\n', { mode: 0o755 })
      const exec = createBranchExec({ readMs: 60_000, actionMs: 200 })
      await expect(exec('git', ['checkout', 'main', '--'], repo)).rejects.toThrow('timed out after 0.2 s')
    })
  })

  it('ends a read at the read limit', async () => {
    await inRepo(async (repo) => {
      const exec = createBranchExec({ readMs: 200, actionMs: 60_000 })
      await expect(exec('git', ['-c', 'alias.nap=!sleep 2', 'nap'], repo)).rejects.toThrow('timed out after 0.2 s')
    })
  })
})

describe('git with no one to answer it', () => {
  it.each([['push'], ['rev-parse']])('is told not to prompt, on %s', async (command) => {
    vi.stubEnv('GIT_TERMINAL_PROMPT', undefined)
    const dir = mkdtempSync(join(tmpdir(), 'apiary-gitprompt-'))
    try {
      const standIn = join(dir, 'git')
      writeFileSync(standIn, '#!/bin/sh\nprintf %s "$GIT_TERMINAL_PROMPT"\n', { mode: 0o755 })
      await expect(createBranchExec()(standIn, [command], dir)).resolves.toBe('0')
    } finally {
      vi.unstubAllEnvs()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
