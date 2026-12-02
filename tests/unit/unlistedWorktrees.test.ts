import { describe, it, expect } from 'vitest'
import type { ProjectNode } from '@shared/types'
import { unlistedWorktrees } from '../../src/renderer/features/git/unlistedWorktrees'

const node = (path: string, children: ProjectNode[] = []): ProjectNode => ({
  kind: 'project', path, label: path.split('/').pop() ?? path, branch: null, isWorktree: false, children, sessions: [],
})
const wt = (path: string) => ({ path, branch: path.split('/').pop() ?? null })

describe('unlistedWorktrees', () => {
  const tree = [node('/r/app', [node('/r/app.worktrees/1.0.12')])]
  const all = [wt('/r/app.worktrees/1.0.12'), wt('/r/app.worktrees/1.0.13'), wt('/r/app.worktrees/made')]

  it('leaves out a worktree with sessions and one made in Apiary', () => {
    const out = unlistedWorktrees(all, '/r/app', tree, { showAllWorktrees: [], createdWorktrees: [{ path: '/r/app.worktrees/made' }] })
    expect(out.map((w) => w.path)).toEqual(['/r/app.worktrees/1.0.13'])
  })

  it('lists none when the folder, or the folder it sits under, shows all its worktrees', () => {
    expect(unlistedWorktrees(all, '/r/app', tree, { showAllWorktrees: ['/r/app'], createdWorktrees: [] })).toEqual([])
    expect(unlistedWorktrees(all, '/r/app.worktrees/1.0.12', tree, { showAllWorktrees: ['/r/app'], createdWorktrees: [] })).toEqual([])
  })
})
