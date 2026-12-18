import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { DriveControl } from './deskControl'
import { text } from './toolKit'

export const NAME_MAX = 200

export const folderLine = (f: ReturnType<DriveControl['folders']>[number]): string =>
  `- ${f.name} (id: ${f.id}) · ${f.branch ?? 'no branch'}${f.worktreeOf === null ? '' : ` · worktree of ${f.worktreeOf}`}`

/** The `worktree` argument of `start_session`: null when absent, a sentence when malformed. */
export function parseWorktree(v: unknown): WorktreeCreateRequest | null | string {
  if (v === undefined || v === null) return null
  const w = typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const name = text(w.name, NAME_MAX)
  const branch = text(w.branch, NAME_MAX)
  if (name === null || branch === null || typeof w.newBranch !== 'boolean') return 'worktree needs a name, a branch and newBranch (true or false).'
  if (w.newBranch) {
    const from = w.from === undefined ? undefined : text(w.from, NAME_MAX)
    if (from === null) return 'worktree.from is a branch name.'
    return { name, branch: from === undefined ? { kind: 'new', branch } : { kind: 'new', branch, from } }
  }
  return { name, branch: { kind: 'local', branch } }
}

/** What an offer's startSession keeps of a worktree request: its name and the branch it is on. */
export function optionalWorktree(w: WorktreeCreateRequest | null): { worktree?: { name: string; branch: string } } {
  return w === null || (w.branch.kind !== 'new' && w.branch.kind !== 'local') ? {} : { worktree: { name: w.name, branch: w.branch.branch } }
}
