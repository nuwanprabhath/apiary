import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { ProjectNode } from '@shared/domain/session'
import type { PlaybookDraft, PlaybookListItem, PlaybookSessionInfo } from '@shared/playbooks/types'
import { createIpcStore } from './createIpcStore'
import { createLocalStore } from './createLocalStore'
import { background, bestEffort, surface } from './policy'
import { treeStore } from './treeStore'

/**
 * The playbooks as main has them (`main/playbooks/`), with who followed each. Main signals
 * `playbooksChanged` after a save, a delete, a follow or a pause; the store then re-reads the list.
 * One subscription and one in-flight fetch however many components read it. `null` until the first answer.
 */
export const playbooksStore = createIpcStore<PlaybookListItem[] | null>({
  scope: 'playbooks',
  initial: null,
  fetch: () => window.apiary.playbooksList(),
  subscribe: (_push, invalidate) => window.apiary.onPlaybooksChanged(invalidate),
})

export function usePlaybooks(): PlaybookListItem[] | null {
  return playbooksStore.useStore()
}

/** Where a playbook with no projects of its own applies; read again on every `playbooksChanged`. Empty until main answers. */
export const playbookDefaultsStore = createIpcStore<string[]>({
  scope: 'playbooks',
  initial: [],
  fetch: () => window.apiary.playbooksDefaultProjects(),
  subscribe: (_push, invalidate) => window.apiary.onPlaybooksChanged(invalidate),
})

export function usePlaybookDefaults(): string[] {
  return playbookDefaultsStore.useStore()
}

/** The chip's "Refresh playbooks": which session asked last, and a count, so its info reads again. */
const refreshes = createLocalStore<{ sessionId: SessionId | null; n: number }>({ sessionId: null, n: 0 })

/**
 * "Refresh playbooks": reads the list again and the chip's info of `sessionId` with `fresh`, so
 * main reads the folder's remote again instead of its minute-old answer.
 */
export function refreshPlaybooks(sessionId: SessionId): void {
  playbooksStore.reload()
  refreshes.set((r) => ({ sessionId, n: r.n + 1 }))
}

/**
 * What the playbooks chip of `sessionId` shows: its project's playbooks, whether its running claude
 * got them, the pause, the one followed last. Read again on every `playbooksChanged` (a save, a
 * follow, a pause) and when the session starts or stops (`running`), since a start is what gives
 * it playbooks. Null until main answers; a failed read leaves the last answer.
 */
export function usePlaybookSessionInfo(sessionId: SessionId, running: boolean): PlaybookSessionInfo | null {
  const list = usePlaybooks()
  const [info, setInfo] = useState<{ sessionId: SessionId; info: PlaybookSessionInfo } | null>(null)
  const refresh = refreshes.useStore()
  const asked = refresh.sessionId === sessionId ? refresh.n : 0
  const seen = useRef(asked)
  useEffect(() => {
    let live = true
    const fresh = asked !== seen.current
    seen.current = asked
    background(window.apiary.playbooksSessionInfo(sessionId, fresh).then((next) => { if (live) setInfo({ sessionId, info: next }) }), 'playbooks')
    return () => { live = false }
  }, [sessionId, running, list, asked])
  return info?.sessionId === sessionId ? info.info : null
}

// -- Commands. The editor awaits a save or a delete and shows main's refusal under its fields
// -- (policy 3, state/policy.ts); a pause is a menu gesture nobody waits on, so a failure is surfaced.

/** Creates (`id` null) or replaces a playbook; rejects with `checkPlaybook`'s sentences. */
export const savePlaybook = (draft: PlaybookDraft): Promise<PlaybookListItem[]> => window.apiary.playbooksSave(draft)

/** Replaces the default projects; resolves with them cleaned. Awaited: Settings shows a refusal under the field. */
export const setPlaybookDefaults = (projects: string[]): Promise<string[]> => window.apiary.playbooksSetDefaultProjects(projects)

/** Puts the playbooks in this order (Settings' drag and Alt+arrows); a failure is surfaced, nobody waits on it. */
export function reorderPlaybooks(ids: string[]): void {
  surface(window.apiary.playbooksReorder(ids), 'Could not reorder the playbooks')
}

export const deletePlaybook = (id: string): Promise<PlaybookListItem[]> => window.apiary.playbooksDelete(id)

/** "Pause in this session" and its undo: until Apiary quits. */
export function setPlaybooksPaused(sessionId: SessionId, paused: boolean): void {
  surface(window.apiary.playbooksSetPaused(sessionId, paused), paused ? 'Could not pause playbooks' : 'Could not resume playbooks')
}

/** At most this many repositories are asked for their web page when the editor opens. */
const MAX_ASKED = 60

/** One session per repository in the tree (a worktree shares its repository's remote, so it is skipped). */
function oneSessionPerRepo(projects: readonly ProjectNode[], out: SessionId[] = []): SessionId[] {
  const first = (p: ProjectNode): SessionId | null => p.sessions[0]?.sessionId ?? p.children.map(first).find((id) => id !== null) ?? null
  for (const p of projects) {
    if (out.length >= MAX_ASKED) break
    if (!p.isWorktree) {
      const id = first(p)
      if (id !== null) out.push(id)
    }
    oneSessionPerRepo(p.children.filter((c) => !c.isWorktree), out)
  }
  return [...new Set(out)]
}

/** A GitLab project path as a playbook keeps it: no surrounding spaces or slashes. */
export const cleanProjectPath = (raw: string): string => raw.trim().replace(/^\/+|\/+$/g, '')

const gitlabPath = (webUrl: string): string => cleanProjectPath(new URL(webUrl).pathname)

/** The GitLab project paths, sorted, of the repositories these sessions are in. */
async function gitlabProjectsOf(ids: readonly SessionId[]): Promise<string[]> {
  const locations = await Promise.all(ids.map((id) => bestEffort(window.apiary.repoWebLocation({ kind: 'session', id }), 'playbooks')))
  const paths = locations.flatMap((l) => (l?.forge === 'gitlab' ? [gitlabPath(l.webUrl)] : []))
  return [...new Set(paths)].sort()
}

/**
 * The GitLab project paths of the repositories Apiary's sessions are in, sorted: what the playbook
 * editor offers. Read from each repository's `origin` through `repoWebLocation`, which main caches
 * per folder; a repository on GitHub or with no remote offers nothing. Empty until main answers.
 */
export function useKnownGitlabProjects(): string[] {
  const tree = treeStore.useTree()
  const asked = useMemo(() => oneSessionPerRepo(tree).join('\n'), [tree])
  const [found, setFound] = useState<string[]>([])
  useEffect(() => {
    let live = true
    const ids = asked === '' ? [] : asked.split('\n') as SessionId[]
    background(gitlabProjectsOf(ids).then((paths) => { if (live) setFound(paths) }), 'playbooks')
    return () => { live = false }
  }, [asked])
  return found
}
