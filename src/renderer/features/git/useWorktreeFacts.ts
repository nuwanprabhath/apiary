import { useEffect, useMemo, useState } from 'react'
import type { FolderWorktree, WorktreeCreateOptions } from '@shared/domain/git'
import { describeError } from '../../ui/errors'
import { listFolderWorktrees, worktreeCreateOptions } from '../../state/git'
import { treeStore } from '../../state/treeStore'
import { useLibraryState } from '../../state/libraryStateStore'
import { unlistedWorktrees } from './unlistedWorktrees'

/** What the New worktree dialog knows about a folder's repository: naming facts, its worktrees, and which of them the sidebar does not list. */
export function useWorktreeFacts(folderPath: string): {
  options: WorktreeCreateOptions | null
  worktrees: FolderWorktree[] | null
  unlisted: FolderWorktree[] | null
  loadError: string | null
} {
  const [options, setOptions] = useState<WorktreeCreateOptions | null>(null)
  const [worktrees, setWorktrees] = useState<FolderWorktree[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const tree = treeStore.useTree()
  const { showAllWorktrees, createdWorktrees } = useLibraryState()

  useEffect(() => {
    let cancelled = false
    worktreeCreateOptions(folderPath)
      .then((o) => { if (!cancelled) setOptions(o) })
      .catch((e: unknown) => { if (!cancelled) setLoadError(describeError(e).message) })
    // Also what lets main start a session in one: it accepts a worktree path git reported.
    listFolderWorktrees(folderPath)
      .then((w) => { if (!cancelled) setWorktrees(w) })
      .catch((e: unknown) => { if (!cancelled) { setWorktrees([]); setLoadError(describeError(e).message) } })
    return () => { cancelled = true }
  }, [folderPath])

  const unlisted = useMemo(
    () => (worktrees === null ? null : unlistedWorktrees(worktrees, folderPath, tree, { showAllWorktrees, createdWorktrees })),
    [worktrees, folderPath, tree, showAllWorktrees, createdWorktrees],
  )
  return { options, worktrees, unlisted, loadError }
}
