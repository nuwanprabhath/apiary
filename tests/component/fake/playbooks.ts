/**
 * Playbooks in the fake, modelled on `PlaybookService` (src/main/playbooks): a save runs the same
 * `checkPlaybook` and refuses with its sentences, mints a UUID for a new one, stamps `updatedAt` and
 * keeps the remembered fill-ins the text still has; a replace names a playbook that exists; a delete
 * of an unknown id changes nothing; a pause is per session. Every change tells every window with
 * `playbooksChanged`. A reorder ignores an unknown id and keeps an unnamed playbook after the rest. A playbook with no projects uses the default projects. A session's chip info comes from `state.playbookSessions` (none: no GitLab
 * project, as every session of the loopback's world). `tests/contract/clauses/playbooks.ts` pins it.
 */
import type { ApiaryApi } from '@shared/api'
import { checkPlaybook, parseFillIns } from '@shared/playbooks/fillIns'
import type { Playbook, PlaybookListItem } from '@shared/playbooks/types'
import type { Env } from './state'

type PlaybooksApi = Pick<ApiaryApi, 'playbooksList' | 'playbooksSave' | 'playbooksDelete' | 'playbooksSetPaused' | 'playbooksSessionInfo'
  | 'playbooksDefaultProjects' | 'playbooksSetDefaultProjects' | 'playbooksReorder'>

const cleanProjects = (projects: readonly string[]): string[] => [...new Set(projects.map((p) => p.trim()).filter((p) => p !== ''))]

export function playbooksApi(env: Env): PlaybooksApi {
  const { state, emit } = env
  const list = (): PlaybookListItem[] => state.playbooks.map((p) => {
    const follows = state.playbookFollows.get(p.id) ?? []
    const sessionIds = [...new Set(follows.map((f) => f.sessionId).reverse())]
    return { ...p, follows: { count: follows.length, last: follows.at(-1)?.at ?? null, sessionIds } }
  })
  const changed = (): void => { emit('playbooksChanged') }
  return {
    playbooksList: async () => list(),
    playbooksSave: async (draft) => {
      const errors = checkPlaybook(draft, state.playbooks, state.playbookDefaults)
      if (errors.length > 0) throw new Error(errors.join(' '))
      const existing = state.playbooks.find((p) => p.id === draft.id)
      if (draft.id !== null && existing === undefined) throw new Error('That playbook no longer exists.')
      const names = new Set(parseFillIns(draft.text).map((f) => f.name))
      const saved: Playbook = {
        id: existing?.id ?? crypto.randomUUID(),
        name: draft.name.trim(), when: draft.when.trim(), text: draft.text, mode: draft.mode,
        projects: cleanProjects(draft.projects), enabled: draft.enabled,
        fillIns: Object.fromEntries(Object.entries(existing?.fillIns ?? {}).filter(([n]) => names.has(n))),
        updatedAt: new Date().toISOString(),
      }
      state.playbooks = existing === undefined ? [...state.playbooks, saved] : state.playbooks.map((p) => (p.id === saved.id ? saved : p))
      changed()
      return list()
    },
    playbooksDelete: async (id) => {
      if (!state.playbooks.some((p) => p.id === id)) return list()
      state.playbooks = state.playbooks.filter((p) => p.id !== id)
      state.playbookFollows.delete(id)
      changed()
      return list()
    },
    playbooksSetPaused: async (sessionId, paused) => {
      if (state.playbooksPaused.has(sessionId) === paused) return
      if (paused) state.playbooksPaused.add(sessionId)
      else state.playbooksPaused.delete(sessionId)
      changed()
    },
    playbooksReorder: async (ids) => {
      const named = [...new Set(ids)].flatMap((id) => state.playbooks.find((p) => p.id === id) ?? [])
      const next = [...named, ...state.playbooks.filter((p) => !named.includes(p))]
      if (next.some((p, i) => p !== state.playbooks[i])) {
        state.playbooks = next
        changed()
      }
      return list()
    },
    playbooksDefaultProjects: async () => [...state.playbookDefaults],
    playbooksSetDefaultProjects: async (projects) => {
      const next = cleanProjects(projects)
      if (next.join('\n') !== state.playbookDefaults.join('\n')) {
        state.playbookDefaults = next
        changed()
      }
      return [...state.playbookDefaults]
    },
    playbooksSessionInfo: async (sessionId) => {
      const known = state.playbookSessions.get(sessionId)
      const project = known?.project ?? null
      const projectsOf = (p: Playbook): string[] => (p.projects.length > 0 ? p.projects : state.playbookDefaults)
      const enabled = project === null ? [] : state.playbooks.filter((p) => p.enabled && projectsOf(p).some((q) => q.toLowerCase() === project.toLowerCase()))
      const mine = state.playbooks.flatMap((p) => (state.playbookFollows.get(p.id) ?? []).filter((f) => f.sessionId === sessionId).map((f) => ({ name: p.name, at: f.at })))
      const lastFollowed = mine.sort((a, b) => a.at.localeCompare(b.at)).at(-1)?.name ?? null
      return {
        launchedWith: known?.launchedWith ?? false, project, playbooks: enabled.map((p) => ({ id: p.id, name: p.name, mode: p.mode })),
        paused: state.playbooksPaused.has(sessionId), lastFollowed,
      }
    },
  }
}
