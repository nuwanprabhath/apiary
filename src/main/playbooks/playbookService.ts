import { randomUUID } from 'node:crypto'
import { checkPlaybook, parseFillIns } from '@shared/playbooks/fillIns'
import type { Playbook, PlaybookDraft, PlaybookListItem } from '@shared/playbooks/types'
import type { JsonStore } from '../fs/jsonStore'
import type { PlaybookFile } from './playbookStore'

/** How many follows each playbook keeps: enough for Settings' count and the recent sessions. */
const FOLLOWS_KEPT = 200

export interface PlaybookServiceDeps {
  store: JsonStore<PlaybookFile>
  /** Injected for tests; the ISO time of a save. */
  now?: () => string
  newId?: () => string
}

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Trimmed, without empties or repeats, in the order given. */
const cleanProjects = (projects: readonly string[]): string[] => [...new Set(projects.map((p) => p.trim()).filter((p) => p !== ''))]

/**
 * The playbooks (`playbooks.json`) and who followed them. Main owns them: the editor sends a draft,
 * this checks it with the same `checkPlaybook` the editor runs, mints the id and stamps `updatedAt`.
 * Pauses are per session and in memory only: a restart forgets them, as it ends the session's claude.
 */
export class PlaybookService {
  private file: PlaybookFile
  private readonly paused = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private readonly now: () => string
  private readonly newId: () => string

  constructor(private readonly deps: PlaybookServiceDeps) {
    this.file = deps.store.load()
    this.now = deps.now ?? (() => new Date().toISOString())
    this.newId = deps.newId ?? randomUUID
  }

  list(): PlaybookListItem[] {
    return this.file.playbooks.map((p) => {
      const follows = this.file.follows[p.id] ?? []
      const sessionIds: string[] = []
      for (let i = follows.length - 1; i >= 0; i--) {
        const id = follows[i]?.sessionId
        if (id !== undefined && !sessionIds.includes(id)) sessionIds.push(id)
      }
      return { ...p, follows: { count: follows.length, last: follows.at(-1)?.at ?? null, sessionIds } }
    })
  }

  save(d: PlaybookDraft): Playbook {
    const errors = checkPlaybook(d, this.file.playbooks, this.file.defaultProjects)
    if (errors.length > 0) throw new Error(errors.join(' '))
    const existing = d.id === null ? undefined : this.file.playbooks.find((p) => p.id === d.id)
    if (d.id !== null && existing === undefined) throw new Error('That playbook no longer exists.')
    const names = new Set(parseFillIns(d.text).map((f) => f.name))
    const fillIns = Object.fromEntries(Object.entries(existing?.fillIns ?? {}).filter(([name]) => names.has(name)))
    const saved: Playbook = {
      id: existing?.id ?? this.newId(),
      name: d.name.trim(), when: d.when.trim(), text: d.text, mode: d.mode,
      projects: cleanProjects(d.projects),
      enabled: d.enabled, fillIns, updatedAt: this.now(),
    }
    const playbooks = existing === undefined
      ? [...this.file.playbooks, saved]
      : this.file.playbooks.map((p) => (p.id === saved.id ? saved : p))
    this.write({ ...this.file, playbooks })
    return saved
  }

  /**
   * Puts the playbooks in the order of `ids`: what Settings, the chip and the MCP tool list them in.
   * An id that names no playbook is ignored, and a playbook it does not name keeps its place after
   * the named ones, so a reorder racing another window's save or delete loses nothing.
   */
  reorder(ids: readonly string[]): void {
    const byId = new Map(this.file.playbooks.map((p) => [p.id, p]))
    const named = [...new Set(ids)].flatMap((id) => byId.get(id) ?? [])
    const playbooks = [...named, ...this.file.playbooks.filter((p) => !named.includes(p))]
    if (playbooks.every((p, i) => p === this.file.playbooks[i])) return
    this.write({ ...this.file, playbooks })
  }

  remove(id: string): void {
    if (!this.file.playbooks.some((p) => p.id === id)) return
    const follows = { ...this.file.follows }
    delete follows[id]
    this.write({ ...this.file, playbooks: this.file.playbooks.filter((p) => p.id !== id), follows })
  }

  defaultProjects(): string[] {
    return [...this.file.defaultProjects]
  }

  /** Replaces the default projects; the cleaned list. Tells every window, as their playbooks may now apply elsewhere. */
  setDefaultProjects(projects: readonly string[]): string[] {
    const defaultProjects = cleanProjects(projects)
    if (defaultProjects.join('\n') !== this.file.defaultProjects.join('\n')) this.write({ ...this.file, defaultProjects })
    return this.defaultProjects()
  }

  /** Where a playbook applies: its own projects, or the default ones when it has none. */
  private projectsOf(p: Playbook): readonly string[] {
    return p.projects.length > 0 ? p.projects : this.file.defaultProjects
  }

  anyApplies(): boolean {
    return this.file.playbooks.some((p) => p.enabled && this.projectsOf(p).length > 0)
  }

  /** The enabled playbooks of a GitLab project path, compared ignoring case; one with no projects of its own uses the defaults. */
  forProject(project: string): Playbook[] {
    return this.file.playbooks.filter((p) => p.enabled && this.projectsOf(p).some((q) => sameText(q, project)))
  }

  byName(project: string, name: string): Playbook | null {
    return this.forProject(project).find((p) => sameText(p.name, name)) ?? null
  }

  /** Keeps the values given in a form as the next form's start; only fill-ins the text has. */
  rememberFillIns(id: string, values: Record<string, string>): void {
    const playbook = this.file.playbooks.find((p) => p.id === id)
    if (playbook === undefined) return
    const names = new Set(parseFillIns(playbook.text).map((f) => f.name))
    const fillIns = { ...playbook.fillIns }
    for (const [name, value] of Object.entries(values)) if (names.has(name)) fillIns[name] = value
    this.write({ ...this.file, playbooks: this.file.playbooks.map((p) => (p.id === id ? { ...p, fillIns } : p)) })
  }

  noteFollow(id: string, sessionId: string, at: string): void {
    if (!this.file.playbooks.some((p) => p.id === id)) return
    const list = [...(this.file.follows[id] ?? []), { sessionId, at }].slice(-FOLLOWS_KEPT)
    this.write({ ...this.file, follows: { ...this.file.follows, [id]: list } })
  }

  /** The name of the playbook `sessionId` followed last, or null. */
  lastFollowedIn(sessionId: string): string | null {
    let last: { name: string; at: string } | null = null
    for (const p of this.file.playbooks) {
      for (const f of this.file.follows[p.id] ?? []) {
        if (f.sessionId === sessionId && (last === null || f.at >= last.at)) last = { name: p.name, at: f.at }
      }
    }
    return last?.name ?? null
  }

  isPaused(sessionId: string): boolean {
    return this.paused.has(sessionId)
  }

  setPaused(sessionId: string, paused: boolean): void {
    if (this.paused.has(sessionId) === paused) return
    if (paused) this.paused.add(sessionId)
    else this.paused.delete(sessionId)
    this.changed()
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private write(next: PlaybookFile): void {
    this.deps.store.save(next)
    this.file = next
    this.changed()
  }

  private changed(): void {
    for (const fn of [...this.listeners]) fn()
  }
}
