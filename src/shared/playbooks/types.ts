import { isRecord } from '../guards'
import { UUID_RE } from '../domain/ids'

/** Whether a session follows a playbook and says so, or asks the person before it starts. */
export type PlaybookMode = 'follow' | 'ask'

export const PLAYBOOK_MODES: readonly PlaybookMode[] = ['follow', 'ask']

export const PLAYBOOK_MODE_LABELS: Record<PlaybookMode, string> = {
  follow: 'Follow it and say so',
  ask: 'Ask me first',
}

/** A saved way of doing something, which Apiary's sessions in its projects can follow. */
export interface Playbook {
  id: string
  name: string
  /** The moment it is for, in the person's words; the agent matches its work against it. */
  when: string
  /** The instructions, word for word, with `{{fill-ins}}`. */
  text: string
  mode: PlaybookMode
  /** GitLab project paths (`group/sub/repo`); a project covers all of its worktrees. Empty: the default projects. */
  projects: string[]
  enabled: boolean
  /** The last value given for each fill-in. Main writes it, never the editor. */
  fillIns: Record<string, string>
  /** ISO time of the last save, so a session can tell it was edited after it started following it. */
  updatedAt: string
}

/** What the editor sends: no fill-in values (main owns them), and a null id for a new playbook. */
export type PlaybookDraft = Omit<Playbook, 'id' | 'fillIns' | 'updatedAt'> & { id: string | null }

export interface PlaybookFollow {
  sessionId: string
  at: string
}

/** For the chip: whether the session's running claude got playbooks, and its project's enabled ones. */
export interface PlaybookSessionInfo {
  launchedWith: boolean
  /** The GitLab project path of the session's folder, or null (no remote, not GitLab). */
  project: string | null
  /** Each with its id, so the chip's pencil can open it in Settings. */
  playbooks: { id: string; name: string; mode: PlaybookMode }[]
  /** "Pause in this session" is on. */
  paused: boolean
  /** The name of the playbook this session followed last, or null. */
  lastFollowed: string | null
}

/** A playbook as Settings lists it, with the sessions that followed it. */
export interface PlaybookListItem extends Playbook {
  follows: { count: number; last: string | null; sessionIds: string[] }
}

/** A playbook id as main mints it (a UUID); what the delete call accepts. */
export function isPlaybookId(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v)
}

/** The shape of a draft crossing IPC; main's `checkPlaybook` then checks the content. */
export function isPlaybookDraft(v: unknown): v is PlaybookDraft {
  return isRecord(v)
    && (v.id === null || isPlaybookId(v.id))
    && typeof v.name === 'string' && typeof v.when === 'string' && typeof v.text === 'string'
    && PLAYBOOK_MODES.some((m) => m === v.mode)
    && Array.isArray(v.projects) && v.projects.every((p) => typeof p === 'string')
    && typeof v.enabled === 'boolean'
}
