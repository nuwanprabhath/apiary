/** An agent's own ids and Apiary's: any id in, one stable UUID out, and back. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asSessionId, PROVIDER_IDS, UUID_RE, type ProviderId } from '@shared/domain/ids'
import { MAX_NATIVE_ID_CHARS } from '../../src/main/store/nativeIds'
import { SessionStore } from '../../src/main/store/sessionStore'
import { at } from '../fixtures/must'

const U = 'aaaaaaaa-0000-4000-8000-000000000001'
let dir: string
let store: SessionStore
const file = (): string => join(dir, 'apiary.db')

const restart = (): void => { store.close(); store = new SessionStore(file()) }

function scanned(sessionId: string, provider: ProviderId): void {
  store.syncProject({ path: '/p', repoRoot: '/p', isWorktree: false, branch: null, exists: true })
  store.syncSessions('/p', [{
    sessionId: asSessionId(sessionId), filePath: `/p/${provider}/${sessionId}.jsonl`, fileMtimeMs: 1, fileSize: 1, cwd: '/p', gitBranch: null,
    title: 't', firstPrompt: null, startedAtMs: 1, lastActiveAtMs: 1, messageCount: null, provider,
  }])
}

/** Reads the database beside the open store. */
function read<T>(ask: (db: Database.Database) => T): T {
  const db = new Database(file())
  try { return ask(db) } finally { db.close() }
}
const rows = (): unknown[] => read((db) => db.prepare('SELECT * FROM session_native').all())

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-native-'))
  store = new SessionStore(file())
})
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

/** Repeatable numbers below `n`. */
function numbers(seed: number): (n: number) => number {
  let state = seed
  return (n) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return (state >>> 8) % n
  }
}

const PIECES = [
  'a', 'A', 'z', '0', '9', '_', '-', '.', '..', '/', '\\', ':', ' ', '%', "'", '"', ';', '$(x)', '?', '*', 'ses_', 'é', 'e\u0301', '漢', '🐝', '\u202e',
  '\n', '\0', '\u007f', '\ud83d', '\udc1d', U, U.toUpperCase(), 'x'.repeat(200),
]

function anyId(below: (n: number) => number): string {
  if (below(5) === 0) return at([U, U.toUpperCase(), U.replace('1', '2'), '', '-r', 'a'], below(6))
  return Array.from({ length: below(6) }, () => at(PIECES, below(PIECES.length))).join('')
}

/** Said again here, by hand: what an id may be. */
const canBeKept = (id: string): boolean =>
  id !== '' && id.length <= 256 && !id.startsWith('-') && Buffer.from(id).toString() === id && ![...id].some((c) => c < ' ' || (c >= '\u007f' && c <= '\u009f'))

describe('any id an agent gives a conversation', () => {
  it.each([1, 2, 3, 4])('is refused, or has one UUID of its own, both ways and across a restart (seed %i)', (seed) => {
    const below = numbers(seed)
    const asked = Array.from({ length: 300 }, () => ({ provider: at(PROVIDER_IDS, below(PROVIDER_IDS.length)), id: anyId(below) }))
    const known = new Map<string, string>()
    for (const { provider, id } of asked.filter((a) => !canBeKept(a.id))) {
      expect(() => store.nativeIds.sessionIdFor(provider, id)).toThrow('cannot be kept')
    }
    expect(rows()).toEqual([])
    for (const { provider, id } of asked.filter((a) => canBeKept(a.id))) {
      const sessionId = store.nativeIds.sessionIdFor(provider, id)
      expect(sessionId).toMatch(UUID_RE)
      expect(store.nativeIds.nativeIdOf(sessionId)).toBe(id)
      const key = `${provider} ${id}`
      expect(known.get(key) ?? sessionId).toBe(sessionId)
      known.set(key, sessionId)
      if (below(2) === 0) scanned(sessionId, provider)
    }
    expect(known.size).toBeGreaterThan(100)
    expect(new Set(known.values()).size).toBe(known.size)

    for (const [key, sessionId] of known) scanned(sessionId, key.slice(0, key.indexOf(' ')) as ProviderId)
    restart()
    for (const [key, sessionId] of [...known].reverse()) {
      const split = key.indexOf(' ')
      expect(store.nativeIds.sessionIdFor(key.slice(0, split) as ProviderId, key.slice(split + 1))).toBe(sessionId)
      expect(store.nativeIds.nativeIdOf(asSessionId(sessionId))).toBe(key.slice(split + 1))
      expect(store.getSession(sessionId)?.provider).toBe(key.slice(0, split))
    }
  })

  it('never quotes a refused id, which may hold anything', () => {
    for (const id of ['-secret', 'secret\n', 'secret'.repeat(100)]) {
      expect(() => store.nativeIds.sessionIdFor('codex', id)).toThrow(/^This conversation cannot be kept: [a-z ]+$/)
    }
    expect(store.nativeIds.sessionIdFor('codex', 'x'.repeat(MAX_NATIVE_ID_CHARS))).toMatch(UUID_RE)
  })
})

describe('looking an id up', () => {
  it('finds what has been kept, and keeps nothing', () => {
    const { nativeIds } = store
    for (const id of ['ses_1', '-r', '', 'x'.repeat(999)]) expect(nativeIds.knownSession('codex', id)).toBeNull()
    expect(nativeIds.knownSession('codex', U)).toBe(U)
    expect(rows()).toEqual([])
    const kept = nativeIds.sessionIdFor('codex', 'ses_1')
    expect(nativeIds.knownSession('codex', 'ses_1')).toBe(kept)
    expect(nativeIds.knownSession('antigravity', 'ses_1')).toBeNull()
  })

  it('does not find another agent\u2019s session under a UUID', () => {
    scanned(U, 'claude')
    expect(store.nativeIds.knownSession('codex', U)).toBeNull()
    const other = store.nativeIds.sessionIdFor('codex', U)
    expect(store.nativeIds.knownSession('codex', U)).toBe(other)
  })
})

describe('a UUID', () => {
  it('that nobody else has is used as it is, with no row', () => {
    expect(store.nativeIds.sessionIdFor('antigravity', U)).toBe(U)
    scanned(U, 'antigravity')
    restart()
    expect(store.nativeIds.sessionIdFor('antigravity', U)).toBe(U)
    expect(store.nativeIds.nativeIdOf(asSessionId(U))).toBe(U)
    expect(rows()).toEqual([])
  })

  it('that another agent’s session has gets another, also when that agent is unknown to this build', () => {
    scanned(U, 'claude')
    expect(store.nativeIds.sessionIdFor('codex', U)).not.toBe(U)
    read((db) => db.prepare("UPDATE session SET provider = 'gemini'").run())
    expect(store.nativeIds.sessionIdFor('antigravity', U)).not.toBe(U)
  })

  it('that Apiary gave to a conversation is not given to one that calls itself that', () => {
    const given = store.nativeIds.sessionIdFor('codex', 'ses_1')
    for (const provider of ['codex', 'antigravity'] as const) {
      const own = store.nativeIds.sessionIdFor(provider, given)
      expect(own).not.toBe(given)
      expect(store.nativeIds.nativeIdOf(own)).toBe(given)
    }
    expect(store.nativeIds.nativeIdOf(given)).toBe('ses_1')
  })
})

describe('the row', () => {
  it('goes with a session removed for good, and stays with one hidden, or kept for its note', () => {
    const [gone, hidden, noted] = (['ses_gone', 'ses_hidden', 'ses_noted'] as const).map((id) => store.nativeIds.sessionIdFor('codex', id))
    const all = [gone, hidden, noted].map((id) => String(id))
    for (const id of all) scanned(id, 'codex')
    store.setArchived(at(all, 1), true)
    store.setNote(at(all, 2), 'mine')
    expect(store.removeMissing('codex', new Set([`/p/codex/${at(all, 1)}.jsonl`]))).toEqual({ removed: [at(all, 0)], kept: [at(all, 2)] })
    expect(rows()).toEqual([
      { provider: 'codex', native_id: 'ses_hidden', session_id: at(all, 1) },
      { provider: 'codex', native_id: 'ses_noted', session_id: at(all, 2) },
    ])
  })

  it('outlives a scan that runs before the session has a file', () => {
    const id = store.nativeIds.sessionIdFor('codex', 'ses_1')
    store.removeMissing('codex', new Set())
    expect(store.nativeIds.sessionIdFor('codex', 'ses_1')).toBe(id)
  })

  it('has its table in a database v2.0.0 made, whose version does not change', () => {
    scanned(U, 'antigravity')
    // What v2.0.0 wrote is what this build writes, without the table.
    read((db) => db.exec('DROP TABLE session_native'))
    const version = read((db) => db.pragma('user_version', { simple: true }))
    restart()
    expect(version).toBe(2)
    expect(read((db) => db.pragma('user_version', { simple: true }))).toBe(2)
    expect(store.getSession(U)?.provider).toBe('antigravity')
    expect(store.nativeIds.sessionIdFor('codex', U)).not.toBe(U)
    expect(rows()).toHaveLength(1)
  })
})
