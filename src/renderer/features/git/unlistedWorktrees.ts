import type { FolderWorktree } from '@shared/domain/git'
import type { ProjectNode } from '@shared/types'

function eachFolder(nodes: readonly ProjectNode[], out: Set<string>): Set<string> {
  for (const n of nodes) {
    out.add(n.path)
    eachFolder(n.children, out)
  }
  return out
}

/**
 * The worktrees of `folder`'s repository the sidebar does not list: not a folder with sessions,
 * not one made or opened in Apiary, and not under a folder showing all its worktrees.
 */
export function unlistedWorktrees(
  worktrees: readonly FolderWorktree[],
  folder: string,
  tree: readonly ProjectNode[],
  listed: { showAllWorktrees: readonly string[]; createdWorktrees: readonly { path: string }[] },
): FolderWorktree[] {
  const root = tree.find((n) => n.path === folder || n.children.some((c) => c.path === folder))?.path ?? folder
  if (listed.showAllWorktrees.includes(root) || listed.showAllWorktrees.includes(folder)) return []
  const shown = eachFolder(tree, new Set(listed.createdWorktrees.map((w) => w.path)))
  return worktrees.filter((w) => !shown.has(w.path))
}
