import { isRecord } from '@shared/guards'
import { str as isText } from '@shared/ipc/guards'
import { PLAYBOOK_MODES, type Playbook, type PlaybookFollow } from '@shared/playbooks/types'
import { JsonStore } from '../fs/jsonStore'

/** `playbooks.json`: the playbooks, the default projects, and the sessions that followed each (by playbook id). */
export interface PlaybookFile {
  playbooks: Playbook[]
  /** Where a playbook with no projects of its own applies. Version 1 files have none. */
  defaultProjects: string[]
  follows: Record<string, PlaybookFollow[]>
}

function parseFillInValues(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {}
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => isText(e[1])))
}

function parsePlaybook(v: unknown): Playbook | null {
  if (!isRecord(v) || !isText(v.id) || !isText(v.name) || !isText(v.when) || !isText(v.text) || !isText(v.updatedAt)) return null
  const mode = PLAYBOOK_MODES.find((m) => m === v.mode)
  if (mode === undefined) return null
  return {
    id: v.id, name: v.name, when: v.when, text: v.text, mode,
    projects: Array.isArray(v.projects) ? v.projects.filter(isText) : [],
    enabled: v.enabled === true,
    fillIns: parseFillInValues(v.fillIns),
    updatedAt: v.updatedAt,
  }
}

function parseFollows(v: unknown): Record<string, PlaybookFollow[]> {
  if (!isRecord(v)) return {}
  const out: Record<string, PlaybookFollow[]> = {}
  for (const [id, list] of Object.entries(v)) {
    if (!Array.isArray(list)) continue
    out[id] = list.filter((f): f is PlaybookFollow => isRecord(f) && isText(f.sessionId) && isText(f.at))
      .map((f) => ({ sessionId: f.sessionId, at: f.at }))
  }
  return out
}

const empty = (): PlaybookFile => ({ playbooks: [], defaultProjects: [], follows: {} })

export function createPlaybookStore(file: string): JsonStore<PlaybookFile> {
  return new JsonStore<PlaybookFile>({
    file,
    // 2: `defaultProjects`; a version 1 file reads as having none, and its project-less playbooks then use them.
    version: 2,
    // It holds the person's instructions and the values they filled in.
    private: true,
    parse: (raw) => {
      if (!isRecord(raw)) return empty()
      const playbooks = Array.isArray(raw.playbooks) ? raw.playbooks.map(parsePlaybook).filter((p): p is Playbook => p !== null) : []
      const defaultProjects = Array.isArray(raw.defaultProjects) ? raw.defaultProjects.filter(isText) : []
      return { playbooks, defaultProjects, follows: parseFollows(raw.follows) }
    },
    fallback: empty,
  })
}
