/**
 * What the database keeps about which provider a session is from: the provider column, the link a
 * provider switch leaves (`session_link`) and what a non-Claude engine forgets (`session_engine`).
 * The two tables have no foreign key, so a row can be written before the session's file is scanned.
 */
import type Database from 'better-sqlite3'
import { asSessionId, isProviderId, type ProviderId, type SessionId } from '@shared/domain/ids'

/** A `session_engine` row. Structurally `providers/journal/types.ts`'s `EngineState`; neither folder may import the other. */
export interface StoredEngine {
  needsLoad: boolean
  model: string | null
  effort: string | null
  permissionMode: string | null
}

interface EngineRow { needs_load: number; model: string | null; effort: string | null; permission_mode: string | null }

export class ProviderStore {
  constructor(private readonly db: Database.Database) {}

  /** The session's provider; null when there is no row, or its provider is one this build does not know. */
  providerOf(sessionId: SessionId): ProviderId | null {
    const raw = this.rawProvider(sessionId)
    return isProviderId(raw) ? raw : null
  }

  /** A row whose provider a newer Apiary wrote: it is listed, and must never be started. */
  isUnknownProvider(sessionId: SessionId): boolean {
    const raw = this.rawProvider(sessionId)
    return raw !== undefined && !isProviderId(raw)
  }

  private rawProvider(sessionId: SessionId): string | undefined {
    return this.db.prepare<[string], { provider: string }>('SELECT provider FROM session WHERE session_id = ?').get(sessionId)?.provider
  }

  /** Records that `sessionId` began as a provider switch from `from`. */
  setLink(sessionId: SessionId, from: SessionId): void {
    this.db.prepare(`
      INSERT INTO session_link (session_id, from_session_id) VALUES (?, ?)
      ON CONFLICT(session_id) DO UPDATE SET from_session_id = excluded.from_session_id
    `).run(sessionId, asSessionId(from))
  }

  engine(sessionId: SessionId): StoredEngine | null {
    const row = this.db.prepare<[string], EngineRow>(
      'SELECT needs_load, model, effort, permission_mode FROM session_engine WHERE session_id = ?',
    ).get(sessionId)
    if (row === undefined) return null
    return { needsLoad: row.needs_load === 1, model: row.model, effort: row.effort, permissionMode: row.permission_mode }
  }

  /** Writes the fields given; a session with no row yet starts as needing a load. */
  updateEngine(sessionId: SessionId, patch: Partial<StoredEngine>): void {
    this.db.transaction(() => {
      const now = this.engine(sessionId) ?? { needsLoad: true, model: null, effort: null, permissionMode: null }
      const next = { ...now, ...patch }
      this.db.prepare(`
        INSERT OR REPLACE INTO session_engine (session_id, needs_load, model, effort, permission_mode) VALUES (?, ?, ?, ?, ?)
      `).run(sessionId, next.needsLoad ? 1 : 0, next.model, next.effort, next.permissionMode)
    })()
  }

  /** Drops what is kept about a session whose row is gone. */
  forget(sessionId: string): void {
    this.db.prepare('DELETE FROM session_link WHERE session_id = ?').run(sessionId)
    this.db.prepare('DELETE FROM session_engine WHERE session_id = ?').run(sessionId)
  }
}
