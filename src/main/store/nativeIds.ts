/**
 * What an agent calls its own conversation, and what Apiary calls it. `session_id` is always a UUID: it is a file
 * name, a tab key and a terminal id. A conversation whose own id is not one, or is already another session's, gets a
 * UUID from Apiary and a `session_native` row; any other keeps its id and has no row.
 */
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { asSessionId, UUID_RE, type ProviderId, type SessionId } from '@shared/domain/ids'

export const MAX_NATIVE_ID_CHARS = 256

/** Why `id` cannot name a conversation, without quoting it; null when it can. */
function faultOf(id: string): string | null {
  if (id === '') return 'its id is empty'
  if (id.length > MAX_NATIVE_ID_CHARS) return 'its id is too long'
  // A lone surrogate is not stored as it came, so two ids could become one.
  if (/[\p{Cc}\p{Cs}]/u.test(id)) return 'its id has characters that are not text'
  // Its program would read it as an option.
  if (id.startsWith('-')) return 'its id starts with a dash'
  return null
}

export class NativeIds {
  /** Ids used as they are, whose sessions may not be scanned into the database yet. */
  private readonly given = new Map<string, ProviderId>()
  private readonly stmtSession: Database.Statement<[ProviderId, string], { session_id: string }>
  private readonly stmtNative: Database.Statement<[string], { native_id: string }>
  private readonly stmtTaken: Database.Statement<[string, ProviderId, string], { one: number }>
  private readonly stmtAdd: Database.Statement<[ProviderId, string, string]>
  private readonly stmtForget: Database.Statement<[string]>

  constructor(db: Database.Database) {
    this.stmtSession = db.prepare('SELECT session_id FROM session_native WHERE provider = ? AND native_id = ?')
    this.stmtNative = db.prepare('SELECT native_id FROM session_native WHERE session_id = ?')
    this.stmtTaken = db.prepare(`
      SELECT 1 AS one FROM session WHERE session_id = ? AND provider <> ?
      UNION ALL SELECT 1 FROM session_native WHERE session_id = ?
    `)
    this.stmtAdd = db.prepare('INSERT INTO session_native (provider, native_id, session_id) VALUES (?, ?, ?)')
    this.stmtForget = db.prepare('DELETE FROM session_native WHERE session_id = ?')
  }

  /**
   * The session of a provider's conversation, the same one on every call and after a restart. Throws for an id that
   * cannot be kept. The row is written here, before the session's file and its own row: whatever stops Apiary in
   * between, no session is left whose conversation is not known.
   */
  sessionIdFor(provider: ProviderId, nativeId: string): SessionId {
    const known = this.stmtSession.get(provider, nativeId)
    if (known !== undefined) return asSessionId(known.session_id)
    const fault = faultOf(nativeId)
    if (fault !== null) throw new Error(`This conversation cannot be kept: ${fault}`)
    if (UUID_RE.test(nativeId) && !this.isTaken(provider, nativeId)) {
      this.given.set(nativeId, provider)
      return asSessionId(nativeId)
    }
    const sessionId = asSessionId(randomUUID())
    this.stmtAdd.run(provider, nativeId, sessionId)
    return sessionId
  }

  /** `sessionIdFor` that keeps nothing: null for a conversation Apiary does not have. A UUID may still be nobody's. */
  knownSession(provider: ProviderId, nativeId: string): SessionId | null {
    const known = this.stmtSession.get(provider, nativeId)
    if (known !== undefined) return asSessionId(known.session_id)
    return UUID_RE.test(nativeId) && !this.isTaken(provider, nativeId) ? asSessionId(nativeId) : null
  }

  /** What the session's own provider calls it. */
  nativeIdOf(sessionId: SessionId): string {
    return this.stmtNative.get(sessionId)?.native_id ?? sessionId
  }

  /** Its session is gone for good. */
  forget(sessionId: string): void {
    this.given.delete(sessionId)
    this.stmtForget.run(sessionId)
  }

  private isTaken(provider: ProviderId, id: string): boolean {
    return (this.given.get(id) ?? provider) !== provider || this.stmtTaken.get(id, provider, id) !== undefined
  }
}
