import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { Offer } from '@shared/domain/proactive'
import type { AgentToken } from './agentToken'
import type { InvestigationMark, ProactiveStore } from './proactiveStore'

/**
 * What an investigation session may not run: it reads, tests and debugs, never edits files,
 * commits, pushes or writes to GitLab. A guard against mistakes, not a sandbox: the shell guard
 * hook and the read-only token back it up.
 */
export const INVESTIGATION_DISALLOWED: readonly string[] = [
  'Edit', 'Write', 'NotebookEdit',
  'Bash(git commit:*)', 'Bash(git push:*)', 'Bash(glab mr create:*)', 'Bash(glab mr merge:*)', 'Bash(glab mr note:*)',
  'Bash(glab ci retry:*)', 'Bash(glab ci cancel:*)', 'Bash(glab ci run:*)', 'Bash(glab api -X:*)', 'Bash(glab api --method:*)',
]

export interface InvestigationLaunchPolicy { disallowedTools: readonly string[]; env: Record<string, string>; settingsFile: string }

export interface InvestigationDeps {
  /** Writes the shell guard's settings and returns their path; throws when it cannot, so no session launches without it. */
  guardSettingsFile: () => string
  now?: () => number
}

/** The part of `SessionDriver` an investigation start needs. */
export interface InvestigationDriver {
  folders(): { id: string; name: string; isRepo: boolean }[]
  startSession(
    folderId: string, text: string, worktree?: WorktreeCreateRequest,
    opts?: { investigate?: boolean; onSessionId?: (sessionId: string) => void },
  ): Promise<{ sessionId: string; folder: { name: string } }>
}

/** A started investigation: its session, and the sentence that goes on the offer's report. */
export interface StartedInvestigation { sessionId: string; text: string }

/**
 * The sessions Regent started to look into an offer. Two things are kept apart: the slot (free
 * once the session ends, `sessionEnded`) and the restriction (kept while the session exists, so a
 * resume is restricted too). The marks live in `proactive.json`.
 */
export class Investigations {
  private readonly freed = new Set<(offerId: string) => void>()
  /** Pty id → the investigation session it was forked from. Invalidated by: the app quitting (a fork's id is learned within seconds). */
  private readonly forks = new Map<string, string>()
  private readonly now: () => number

  constructor(private readonly store: ProactiveStore, private readonly token: Pick<AgentToken, 'env'>, private readonly deps: InvestigationDeps) {
    this.now = deps.now ?? Date.now
  }

  mark(sessionId: string, offerId: string): void {
    this.put({ sessionId, offerId, startedAt: this.now() })
  }

  /** Written at once: a quit straight after the mark must not lose the restriction. */
  private put(mark: InvestigationMark): void {
    this.store.update((d) => ({ ...d, investigations: [...d.investigations.filter((i) => i.sessionId !== mark.sessionId), mark] }))
    this.store.flush()
  }

  /**
   * `to` continues the investigation `from` (a `/clear`, a fork, a terminal that moved to another
   * session): it is restricted from its next launch on. It holds no slot of its own, so it starts ended.
   */
  follow(from: string, to: string): void {
    const source = this.store.read().investigations.find((i) => i.sessionId === from)
    if (source === undefined || from === to || this.isInvestigation(to)) return
    const at = this.now()
    this.put({ sessionId: to, offerId: source.offerId, startedAt: at, endedAt: at })
  }

  /** A pty was started to fork `parent`; the session it ends up on descends from it. */
  noteFork(ptyId: string, parent: string): void {
    if (this.isInvestigation(parent)) this.forks.set(ptyId, parent)
  }

  /** What `ClaudeSessionTracker` reports: each pty's current session. One that is on another session than it began as is followed. */
  followPtys(sessions: Record<string, { sessionId: string }>): void {
    for (const [ptyId, info] of Object.entries(sessions)) this.follow(this.forks.get(ptyId) ?? ptyId, info.sessionId)
  }

  /** Told the offer id of each investigation whose slot is freed. */
  onSlotFree(listener: (offerId: string) => void): () => void {
    this.freed.add(listener)
    return () => { this.freed.delete(listener) }
  }

  /** The session ended or was closed: its slot is free; it stays restricted. Returns the offer id the first time, null otherwise. */
  sessionEnded(sessionId: string): string | null {
    const found = this.store.read().investigations.find((i) => i.sessionId === sessionId)
    if (found === undefined || found.endedAt !== undefined) return null
    const endedAt = this.now()
    this.store.update((d) => ({ ...d, investigations: d.investigations.map((i) => (i.sessionId === sessionId ? { ...i, endedAt } : i)) }))
    for (const listener of this.freed) listener(found.offerId)
    return found.offerId
  }

  /** Whether the session is one Regent started to investigate: it stays so for as long as the session exists. */
  isInvestigation(sessionId: string): boolean {
    return this.store.read().investigations.some((i) => i.sessionId === sessionId)
  }

  /**
   * Forgets the marks of sessions the store no longer knows in any form (an archived session is
   * known: restoring it must find it restricted). Their slots are freed first.
   */
  prune(exists: (sessionId: string) => boolean): void {
    for (const mark of this.store.read().investigations) {
      if (exists(mark.sessionId)) continue
      this.sessionEnded(mark.sessionId)
      this.store.update((d) => ({ ...d, investigations: d.investigations.filter((i) => i.sessionId !== mark.sessionId) }))
    }
  }

  /** Asynchronous because unsealing the token is. Rejects when the guard cannot be written. */
  async launchPolicy(sessionId: string): Promise<InvestigationLaunchPolicy | null> {
    if (!this.isInvestigation(sessionId)) return null
    const settingsFile = this.deps.guardSettingsFile()
    return { disallowedTools: INVESTIGATION_DISALLOWED, env: await this.token.env(), settingsFile }
  }
}

/** A short, git-safe tag from the offer id, for the worktree's folder and branch names. */
const tagOf = (offerId: string): string => offerId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'x'

/**
 * Starts a session on the offer's action. It is marked as soon as it has an id, before its claude
 * launches, so the restrictions hold from the first start. In a git repository it runs in a new
 * worktree (the action's own, or one named after the offer), so its shell cannot change the
 * person's checkout; in any other folder it runs there, and the report says so.
 */
export async function startInvestigation(
  driver: InvestigationDriver, investigations: Investigations,
  action: { folderId: string; message: string; worktree?: WorktreeCreateRequest }, offer: Pick<Offer, 'id'>,
): Promise<StartedInvestigation> {
  const folder = driver.folders().find((f) => f.id === action.folderId)
  if (folder === undefined) throw new Error(`Unknown folder id: ${action.folderId.slice(0, 80)}`)
  const tag = tagOf(offer.id)
  const worktree = action.worktree ?? (folder.isRepo ? { name: `${folder.name}-investigate-${tag}`, branch: { kind: 'new' as const, branch: `regent/investigate-${tag}` } } : undefined)
  const started = await driver.startSession(action.folderId, action.message, worktree, {
    investigate: true, onSessionId: (id) => { investigations.mark(id, offer.id) },
  })
  const where = worktree !== undefined
    ? `in a new worktree, ${started.folder.name}`
    : `in ${folder.name}; ${folder.name} is not a git repository, so it runs in the folder itself, not in a new worktree`
  return { sessionId: started.sessionId, text: `Started an investigation ${where} (session ${started.sessionId}).` }
}
