import { keepsOwnFiles } from './providers'
import type { ProjectNode, SessionNode } from './types'

/** Pure walks of the session tree, shared by the renderer's stores and the local filter. */

/** How many sessions the tree holds, at any depth. */
export function countSessions(nodes: ProjectNode[]): number {
  return nodes.reduce((n, node) => n + node.sessions.length + countSessions(node.children), 0)
}

export function findSessionById(nodes: ProjectNode[], id: string): SessionNode | null {
  for (const node of nodes) {
    const hit = node.sessions.find((s) => s.sessionId === id)
    if (hit) return hit
    const inChild = findSessionById(node.children, id)
    if (inChild) return inChild
  }
  return null
}

/** Every session in the tree by id, at any depth. */
export function flattenTree(nodes: ProjectNode[], into = new Map<string, SessionNode>()): Map<string, SessionNode> {
  for (const node of nodes) {
    for (const s of node.sessions) into.set(s.sessionId, s)
    flattenTree(node.children, into)
  }
  return into
}

/**
 * Finds a Claude session by working directory among ids not present in `excludeIds` — used to spot
 * the one session the watcher just discovered in a folder a "new session" request was made against,
 * without mistaking an already-existing session in that same (possibly non-empty) folder for it.
 */
export function findNewClaudeSessionByCwd(
  nodes: ProjectNode[],
  cwd: string,
  excludeIds: Set<string>,
): SessionNode | null {
  for (const node of nodes) {
    const hit = node.sessions.find((s) => keepsOwnFiles(s.provider) && s.cwd === cwd && !excludeIds.has(s.sessionId))
    if (hit) return hit
    const inChild = findNewClaudeSessionByCwd(node.children, cwd, excludeIds)
    if (inChild) return inChild
  }
  return null
}
