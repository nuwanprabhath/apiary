/*
 * SessionActions: the per-session mutations - rename, note, remove, move. Owns no
 * state. A move asks what runs now (`RunningSessions`) plus the pty manager; a removal asks `keptBy`. Every id goes through SessionResolver.requireSession first.
 */
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { UNKNOWN_AGENT_TEXT } from '@shared/domain/provider'
import type { NotChecked } from '@shared/domain/session'
import { PROVIDERS } from '@shared/providers'
import { errorMessage } from '@shared/errors'
import { realPathInside } from '../fs/confine'
import { moveFile } from '../fs/moveFile'
import { log } from '../log/logger'
import type { WorktreeResolver } from '../git/worktreeResolver'
import type { SessionStore } from '../store/sessionStore'
import type { SessionSource } from '../sources/claudeProjects'
import type { SessionResolver } from './sessionResolver'
import type { SearchService } from '../search/searchService'
import type { ProviderRegistry } from '../providers/registry'
import { notCheckedText, type RunningSessions } from '../providers/runningSessions'
import type { PtyManager } from '../pty/ptyManager'

export interface SessionActionsDeps {
  store: SessionStore
  source: SessionSource
  resolver: SessionResolver
  search: SearchService
  pty: PtyManager
  worktrees: WorktreeResolver
  providers: Pick<ProviderRegistry, 'capabilities'>
  running: Pick<RunningSessions, 'look'>
  /** Erases what Apiary derived from a removed session (its search chunks, its digests). */
  forgetDerived: (id: SessionId) => Promise<void>
  /** Removes the text of Apiary's own journal of a session; false when this build writes none for its agent. */
  trimJournal: (id: SessionId) => Promise<boolean>
  /** Where Apiary's own journals are. */
  journalsDir: string
  /** What has the conversation, `unknown` when only nobody can tell; null when nothing has. Ends a chat that only waits (`sessionInUse`). */
  keptBy: (id: SessionId, anyway: boolean) => Promise<{ why: string; unknown: string | null } | null>
}

export class SessionActions {
  constructor(private readonly deps: SessionActionsDeps) {}

  /**
   * Saves the user's note for a session, and writes it to the index here rather than leaving it to
   * the next background pass, so it is searchable at once.
   */
  async setSessionNote(sessionId: string, note: string): Promise<void> {
    this.deps.resolver.requireSession(sessionId)
    const trimmed = note.trim()
    this.deps.store.setNote(sessionId, trimmed === '' ? null : trimmed)
    this.deps.search.putNoteIfEnabled(sessionId, trimmed === '' ? null : trimmed)
  }

  /**
   * The note for one session. `getSession` is an indexed lookup by primary key; `allSessions().find(...)`
   * would map and scan every row in the store.
   */
  sessionNote(sessionId: string): string {
    return this.deps.store.getSession(sessionId)?.note ?? ''
  }

  /**
   * Sets (or, given an empty/whitespace-only string, clears) a session's user-facing title.
   * The session must already be one this store knows about.
   */
  async renameSession(sessionId: string, title: string): Promise<void> {
    this.deps.resolver.requireSession(sessionId)
    const trimmed = title.trim()
    this.deps.store.setCustomTitle(sessionId, trimmed === '' ? null : trimmed)
  }

  /**
   * Removes a session from Apiary's own view without touching the JSONL file it was read from
   * (`~/.claude/projects` stays strictly read-only — see the comment on `SessionStore.setArchived`).
   * Refuses while anything has it open: silently hiding a session that is still being written to
   * would make it unreachable from the UI while the process outlives it. Where nobody can tell, it is
   * the person's to say: nothing is done without `anyway`.
   */
  async removeSession(sessionId: string, anyway = false): Promise<NotChecked | null> {
    const { filePath } = this.deps.resolver.requireSession(sessionId)
    const use = await this.deps.keptBy(asSessionId(sessionId), anyway)
    if (use !== null) {
      if (use.unknown === null) throw new Error(use.why)
      return { notChecked: use.why }
    }
    this.deps.store.setArchived(sessionId, true)
    // The session stays removed even when erasing its derived data fails; the sweeper retries.
    try {
      if (!await this.deps.trimJournal(asSessionId(sessionId))) await this.deleteUnwrittenJournal(filePath)
      await this.deps.forgetDerived(asSessionId(sessionId))
    } catch (e) {
      log.warn('privacy','could not erase a removed session\'s derived data', { error: errorMessage(e) })
    }
    return null
  }

  /**
   * A journal this build does not write (a newer Apiary's agent) cannot be cut to its head, so it goes
   * whole. Only inside Apiary's journals folder: any other file is the agent's own.
   */
  private async deleteUnwrittenJournal(filePath: string): Promise<void> {
    const file = await realPathInside(this.deps.journalsDir, filePath)
    if (file !== null) await rm(file)
  }

  /**
   * Moves a session's transcript into another worktree's Claude projects directory and points the
   * store at it from then on. Refused outright while the session is live: a running pty cannot be
   * asked to change the directory a whole process tree is rooted in. Refused too for an agent that
   * keeps its conversations itself: the file here is only Apiary's journal of one.
   * `anyway` as for `removeSession`.
   */
  async moveSession(sessionId: string, targetProjectPath: string, anyway = false): Promise<NotChecked | null> {
    const session = this.deps.resolver.requireSession(sessionId)
    if (session.provider === 'unknown') throw new Error(UNKNOWN_AGENT_TEXT)
    if (!this.deps.providers.capabilities(session.provider).sessions.move) {
      throw new Error(`${PROVIDERS[session.provider].text.label} sessions cannot be moved to another folder.`)
    }
    // The pty is asked too: a process started a moment ago may not name its session yet. Moving the
    // JSONL out from under a running Claude Code makes it recreate the file at the old path,
    // splitting the history.
    const now = await this.deps.running.look()
    if (this.deps.pty.has(sessionId) || now.isRunning(session.sessionId)) {
      throw new Error('This session is still running — stop it before moving it to another worktree.')
    }
    const unknown = now.whyUnknown(session.provider)
    if (unknown !== null && !anyway) return { notChecked: notCheckedText(PROVIDERS[session.provider].text.label, unknown) }
    if (!existsSync(session.filePath)) {
      throw new Error(`This session's transcript file is no longer on disk: ${session.filePath}`)
    }
    // The renderer's path is checked against a row this store already holds before it touches the
    // filesystem (as `newSessionInProject` does).
    const known = this.deps.store.getProject(targetProjectPath)
    if (!known) throw new Error(`Unknown project: ${targetProjectPath}`)
    const target = await this.deps.worktrees.resolveProject(known.path)

    const targetFile = this.deps.source.transcriptPathFor(target.path, sessionId)
    const targetDir = dirname(targetFile)
    if (existsSync(targetFile)) {
      throw new Error(`A session already exists there: ${targetFile}`)
    }

    await mkdir(targetDir, { recursive: true })
    await moveFile(session.filePath, targetFile)

    this.deps.store.syncProject(target)
    this.deps.store.recordSessionMove(sessionId, target.path, target.path, targetFile)
    return null
  }
}
