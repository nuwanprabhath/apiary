import { useMemo } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { ProjectNode } from '@shared/domain/session'
import { commonForgeHost, type RepoWebLocation } from '@shared/mentions/repoWebLocation'
import { createKeyedIpcStore } from './createIpcStore'
import { bestEffort } from './policy'
import { treeStore } from './treeStore'

/** At most this many repositories are asked for their web page. */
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

const NO_REPOS: RepoWebLocation[] = []

/**
 * The web pages of the repositories behind a set of sessions (the key: their ids, one per line),
 * read from each `origin` through `repoWebLocation`, which main caches per folder. Nothing pushes
 * it: a new key is a new set of repositories. Held while anything reads it, for the window.
 */
const knownReposStore = createKeyedIpcStore<RepoWebLocation[]>({
  scope: 'git',
  initial: NO_REPOS,
  fetch: async (key) => {
    const ids = key === '' ? [] : key.split('\n') as SessionId[]
    const found = await Promise.all(ids.map((id) => bestEffort(window.apiary.repoWebLocation({ kind: 'session', id }), 'git')))
    return found.filter((l): l is RepoWebLocation => l !== null)
  },
  subscribe: () => () => {},
  keysOf: () => [],
})

/**
 * The web pages of the repositories Apiary's sessions are in: one session asked per repository,
 * a repository with no forge remote left out. Empty until main answers.
 */
export function useKnownRepos(): RepoWebLocation[] {
  const tree = treeStore.useTree()
  const asked = useMemo(() => oneSessionPerRepo(tree).join('\n'), [tree])
  return knownReposStore.useStore(asked)
}

/**
 * The GitLab origin those repositories share (the most common one when they span several hosts),
 * for linking `group/project#12` where no project is known: Regent's chat, a user's own resident,
 * a session in a folder with no repository. Null until main answers, and with no GitLab repository.
 */
export function useKnownGitlabHost(): RepoWebLocation | null {
  const repos = useKnownRepos()
  return useMemo(() => commonForgeHost(repos, 'gitlab'), [repos])
}
