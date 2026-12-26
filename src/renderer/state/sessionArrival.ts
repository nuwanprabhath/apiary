import type { ProjectNode, SessionNode } from '@shared/types'
import { findSessionById } from '@shared/treeWalk'
import { background } from './policy'
import { treeStore } from './treeStore'

/**
 * Hands `found` the session as soon as the tree has it. A chat Claude has not finished starting has
 * no file yet, so no row, for as long as that start takes. Returns how to stop waiting.
 */
export function onceListed(id: string, found: (session: SessionNode) => void): () => void {
  let stopped = false
  let unsubscribe = (): void => {}
  const stop = (): void => { stopped = true; unsubscribe() }
  const look = async (tree: Promise<ProjectNode[]>): Promise<void> => {
    const session = findSessionById(await tree, id)
    if (stopped || session === null) return
    stop()
    found(session)
  }
  unsubscribe = treeStore.onChanged(() => { background(look(treeStore.current()), 'tabs') })
  background(look(treeStore.reloadNow()), 'tabs')
  return stop
}
