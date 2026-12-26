import { asSessionId } from '@shared/domain/ids'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { SessionStore } from '../../src/main/store/sessionStore'
import { at } from '../contract/must'
import type { SessionMeta, ProjectInfo } from '@shared/types'

let dir: string
let store: SessionStore

const project = (path: string): ProjectInfo => ({
  path, repoRoot: path, isWorktree: false, branch: 'main', exists: true,
})

const meta = (id: string, cwd: string, over: Partial<SessionMeta> = {}): SessionMeta => ({
  sessionId: asSessionId(id),
  filePath: `${cwd}/.jsonl/${id}.jsonl`,
  fileMtimeMs: 1000,
  fileSize: 500,
  cwd,
  gitBranch: 'main',
  title: `Title ${id}`,
  firstPrompt: 'hello',
  startedAtMs: 900,
  lastActiveAtMs: 1000,
  messageCount: null,
  ...over,
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-db-'))
  store = new SessionStore(join(dir, 'apiary.db'))
})
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

describe('SessionStore', () => {
  it('finds the sessions an id written short fits, never a deleted one', () => {
    const ids = ['a0c3ffac-1', 'a0c3ffac-2', 'a0c3ffad-1', 'a0c3ffac-3']
    store.syncProject(project('/p'))
    store.syncSessions('/p', ids.map((id) => meta(id, '/p')))
    store.setArchived('a0c3ffac-3', true)
    expect(store.sessionIdsStarting('a0c3ffac', 9)).toEqual(['a0c3ffac-1', 'a0c3ffac-2'])
    expect(store.sessionIdsStarting('a0c3ffac', 1)).toHaveLength(1)
    expect(store.sessionIdsStarting('b', 9)).toEqual([])
  })

  it('stores projects and sessions, hidden until imported', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    expect(store.allSessions()).toHaveLength(1)
    expect(store.visibleSessions()).toHaveLength(0)
    expect(store.visibleProjects()).toHaveLength(0)
  })

  it('shows a session and its project once imported', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    store.setImported(['s1'], true)
    expect(store.visibleSessions().map((s) => s.sessionId)).toEqual(['s1'])
    expect(store.visibleProjects().map((p) => p.path)).toEqual(['/home/nuwan/app'])
  })

  it('visibleProjects only returns projects whose own session is imported', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncProject(project('/home/nuwan/other'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    store.syncSessions('/home/nuwan/other', [meta('s2', '/home/nuwan/other')])
    store.setImported(['s1'], true)
    expect(store.visibleProjects().map((p) => p.path)).toEqual(['/home/nuwan/app'])

    store.setImported(['s2'], true)
    expect(store.visibleProjects().map((p) => p.path)).toEqual(['/home/nuwan/app', '/home/nuwan/other'])
  })

  it('auto-imports new sessions in an auto-import project', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.setAutoImport('/home/nuwan/app', true)
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    expect(store.visibleSessions().map((s) => s.sessionId)).toEqual(['s1'])
  })

  it('does not auto-import into a project without the flag', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    expect(store.visibleSessions()).toHaveLength(0)
  })

  it('updates changed metadata on rescan without losing the imported flag', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    store.setImported(['s1'], true)
    store.syncSessions('/home/nuwan/app', [
      meta('s1', '/home/nuwan/app', { title: 'Renamed', fileSize: 900, lastActiveAtMs: 2000 }),
    ])
    const s = store.getSession('s1')!
    expect(s.title).toBe('Renamed')
    expect(s.fileSize).toBe(900)
    expect(s.imported).toBe(true)
  })

  it('records a computed message count', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    store.setMessageCount('s1', 142)
    expect(store.getSession('s1')!.messageCount).toBe(142)
  })

  it('persists across reopen', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    store.setImported(['s1'], true)
    store.close()
    const reopened = new SessionStore(join(dir, 'apiary.db'))
    expect(reopened.visibleSessions()).toHaveLength(1)
    reopened.close()
    store = new SessionStore(join(dir, 'apiary.db'))
  })

  it('session_account survives reopening the database', () => {
    expect(store.getSessionAccount('new-one')).toBeNull()
    store.setSessionAccount('new-one', 'work')
    store.setSessionAccount('new-one', 'personal')
    store.close()
    store = new SessionStore(join(dir, 'apiary.db'))
    expect(store.getSessionAccount('new-one')).toBe('personal')
  })

  it('archiving a session hides it without touching imported, and re-importing un-archives it', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app')])
    store.setImported(['s1'], true)
    expect(store.visibleSessions()).toHaveLength(1)

    store.setArchived('s1', true)
    expect(store.visibleSessions()).toHaveLength(0)
    // Still discoverable (e.g. by the Import dialog) and still marked imported underneath —
    // archiving is purely a visibility flag, not an undo of the import itself.
    expect(store.allSessions()).toHaveLength(1)
    expect(store.getSession('s1')!.imported).toBe(true)

    // A rescan picking up unrelated metadata changes must not un-archive it by accident.
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app', { fileSize: 999 })])
    expect(store.visibleSessions()).toHaveLength(0)

    // Explicitly re-importing it (ticking it in the Import dialog again) is the one thing that
    // brings it back.
    store.setImported(['s1'], true)
    expect(store.visibleSessions()).toHaveLength(1)
  })

  it('marks a project stale when its directory is gone', () => {
    store.syncProject({ ...project('/home/nuwan/gone'), exists: false })
    expect(at(store.allProjects(), 0).exists).toBe(false)
  })

  it('a custom title overrides the scanned one, and survives a rescan', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app', { title: 'Scanned title' })])
    store.setCustomTitle('s1', 'My renamed session')
    expect(store.getSession('s1')!.title).toBe('My renamed session')

    // A later rescan (e.g. Claude eventually writing its own `ai-title`) must not silently
    // revert the rename — syncSessions only ever writes the scanned `title` column, never
    // `custom_title`.
    store.syncSessions('/home/nuwan/app', [
      meta('s1', '/home/nuwan/app', { title: 'A different scanned title' }),
    ])
    expect(store.getSession('s1')!.title).toBe('My renamed session')
  })

  it('clearing a custom title reverts display back to the scanned one', () => {
    store.syncProject(project('/home/nuwan/app'))
    store.syncSessions('/home/nuwan/app', [meta('s1', '/home/nuwan/app', { title: 'Scanned title' })])
    store.setCustomTitle('s1', 'Renamed')
    store.setCustomTitle('s1', null)
    expect(store.getSession('s1')!.title).toBe('Scanned title')
  })

  // Regression test: `custom_title` was added to the schema after the `session` table already
  // existed in the wild. `CREATE TABLE IF NOT EXISTS` alone leaves an already-existing table
  // untouched, so opening a database file created before this column existed must not crash (nor
  // silently behave as if every session had no custom title support at all) — it needs the
  // explicit `ALTER TABLE` migration in the constructor to actually run.
  it('adds custom_title via migration when opening a database created before that column existed', () => {
    store.close()
    const dbPath = join(dir, 'apiary.db')
    rmSync(dbPath, { force: true })

    const raw = new Database(dbPath)
    raw.exec(`
      CREATE TABLE project (
        path TEXT PRIMARY KEY, repo_root TEXT, is_worktree INTEGER NOT NULL DEFAULT 0,
        branch TEXT, exists_flag INTEGER NOT NULL DEFAULT 1, auto_import INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE session (
        session_id TEXT PRIMARY KEY, project_path TEXT NOT NULL REFERENCES project(path),
        title TEXT, first_prompt TEXT, cwd TEXT, git_branch TEXT,
        started_at_ms INTEGER, last_active_ms INTEGER, message_count INTEGER,
        file_path TEXT NOT NULL, file_mtime_ms INTEGER NOT NULL, file_size INTEGER NOT NULL,
        imported INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0
      );
    `)
    raw.prepare(`
      INSERT INTO project (path, repo_root, branch) VALUES ('/home/nuwan/app', '/home/nuwan/app', 'main')
    `).run()
    raw.prepare(`
      INSERT INTO session (session_id, project_path, title, file_path, file_mtime_ms, file_size)
      VALUES ('s1', '/home/nuwan/app', 'Pre-migration title', '/x.jsonl', 1000, 500)
    `).run()
    raw.close()

    const reopened = new SessionStore(dbPath)
    expect(reopened.getSession('s1')!.title).toBe('Pre-migration title')
    reopened.setCustomTitle('s1', 'Renamed after migration')
    expect(reopened.getSession('s1')!.title).toBe('Renamed after migration')
    reopened.close()
    store = new SessionStore(dbPath) // afterEach expects `store` to be a live, closeable handle
  })

  describe('syncAll (MAIN-2)', () => {
    it('syncs every project and session from one pass in a single commit', () => {
      store.syncAll([
        { info: project('/home/nuwan/app'), metas: [meta('s1', '/home/nuwan/app')] },
        { info: project('/home/nuwan/other'), metas: [meta('s2', '/home/nuwan/other')] },
      ])
      expect(store.allProjects().map((p) => p.path)).toEqual(['/home/nuwan/app', '/home/nuwan/other'])
      expect(store.allSessions().map((s) => s.sessionId).sort()).toEqual(['s1', 's2'])
    })

    it('leaves no partial rows behind when a pass fails half-way', () => {
      store.syncAll([{ info: project('/home/nuwan/app'), metas: [meta('s1', '/home/nuwan/app')] }])
      const before = store.allSessions().length
      expect(() => {
        store.syncAll([
          { info: project('/home/nuwan/other'), metas: [meta('s2', '/home/nuwan/other')] },
          // `file_path` is NOT NULL in the schema; a null here fails the insert, simulating a
          // refresh that threw partway through the batch.
          {
            info: project('/home/nuwan/third'),
            metas: [{ ...meta('s3', '/home/nuwan/third'), filePath: null as unknown as string }],
          },
        ])
      }).toThrow()
      // Neither the project from the failed batch nor its session made it in, and the earlier,
      // already-committed pass is untouched.
      expect(store.allSessions()).toHaveLength(before)
      expect(store.getProject('/home/nuwan/other')).toBeNull()
    })
  })

  describe('fileStamps and distinctCwds (MAIN-1)', () => {
    it('reports every session file path with its recorded size and mtime', () => {
      store.syncProject(project('/home/nuwan/app'))
      store.syncSessions('/home/nuwan/app', [
        meta('s1', '/home/nuwan/app', { filePath: '/home/nuwan/app/.jsonl/s1.jsonl', fileSize: 111, fileMtimeMs: 222 }),
      ])
      const stamps = store.fileStamps('claude')
      expect(stamps.get('/home/nuwan/app/.jsonl/s1.jsonl')).toEqual({ size: 111, mtimeMs: 222 })
    })

    it('lists every distinct raw cwd recorded across sessions', () => {
      store.syncProject(project('/home/nuwan/app'))
      store.syncSessions('/home/nuwan/app', [
        meta('s1', '/home/nuwan/app'),
        meta('s2', '/home/nuwan/app'),
      ])
      expect(store.distinctCwds()).toEqual(['/home/nuwan/app'])
    })
  })

  describe('removeMissing and the schema version', () => {
    it('removes rows whose transcript is gone, keeps those with a note or title', () => {
      store.syncProject(project('/home/nuwan/app'))
      store.syncProject(project('/home/nuwan/empty'))
      store.syncSessions('/home/nuwan/app', [
        meta('s1', '/home/nuwan/app'), meta('s2', '/home/nuwan/app'),
        meta('s3', '/home/nuwan/app'), meta('s4', '/home/nuwan/app'),
      ])
      store.setNote(asSessionId('s3'), 'keep me')
      store.setCustomTitle(asSessionId('s4'), 'mine')
      store.setSessionAccount(asSessionId('s2'), 'acc')
      const res = store.removeMissing('claude', new Set([meta('s1', '/home/nuwan/app').filePath]))
      expect(res.removed).toEqual(['s2'])
      expect(res.kept.sort()).toEqual(['s3', 's4'])
      expect(store.getSession(asSessionId('s2'))).toBeNull()
      expect(store.getSessionAccount(asSessionId('s2'))).toBeNull()
      expect(store.getSession(asSessionId('s3'))).not.toBeNull()
      expect(store.getProject('/home/nuwan/empty')).toBeNull()
      expect(store.getProject('/home/nuwan/app')).not.toBeNull()
    })

    it('migrates a database from before versions and keeps its rows', () => {
      store.close()
      const path = join(dir, 'old.db')
      const old = new Database(path)
      old.exec(`CREATE TABLE project (path TEXT PRIMARY KEY, repo_root TEXT, is_worktree INTEGER NOT NULL DEFAULT 0, branch TEXT, exists_flag INTEGER NOT NULL DEFAULT 1, auto_import INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE session (session_id TEXT PRIMARY KEY, project_path TEXT NOT NULL, title TEXT, first_prompt TEXT, cwd TEXT, git_branch TEXT, started_at_ms INTEGER, last_active_ms INTEGER, message_count INTEGER, file_path TEXT NOT NULL, file_mtime_ms INTEGER NOT NULL, file_size INTEGER NOT NULL, imported INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0);
        INSERT INTO project (path) VALUES ('/p');
        INSERT INTO session (session_id, project_path, file_path, file_mtime_ms, file_size) VALUES ('old', '/p', '/p/old.jsonl', 1, 1);`)
      old.close()
      store = new SessionStore(path)
      expect(store.getSession(asSessionId('old'))?.sessionId).toBe('old')
      store.setNote(asSessionId('old'), 'n')
      store.close()
      const check = new Database(path)
      expect(check.pragma('user_version', { simple: true })).toBe(2)
      check.close()
      store = new SessionStore(path)
    })
  })

  describe('providers', () => {
    it('migrates a version 1 database: every row is claude, and opening it again changes nothing', () => {
      const path = join(dir, 'v1.db')
      makeV1(path)
      const first = new SessionStore(path)
      expect(first.allSessions().map((s) => [s.sessionId, s.provider, s.continuedFrom, s.note]).sort()).toEqual(
        [['s1', 'claude', null, 'mine'], ['s2', 'claude', null, null]],
      )
      first.close()
      const once = dump(path)
      new SessionStore(path).close()
      expect(dump(path)).toEqual(once)
    })

    it('finishes a migration that stopped after the column was added', () => {
      const whole = join(dir, 'whole.db')
      const half = join(dir, 'half.db')
      makeV1(whole)
      makeV1(half)
      const db = new Database(half)
      db.exec("ALTER TABLE session ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude'")
      db.close()
      new SessionStore(whole).close()
      new SessionStore(half).close()
      expect(dump(half)).toEqual(dump(whole))
    })

    it("a scan of one provider keeps the other's rows", () => {
      store.syncProject(project('/p'))
      store.syncSessions('/p', [meta('c1', '/p'), { ...meta('a1', '/p'), provider: 'antigravity' }])
      expect([...store.fileStamps('claude').keys()]).toEqual([meta('c1', '/p').filePath])
      expect([...store.fileStamps('antigravity').keys()]).toEqual([meta('a1', '/p').filePath])
      expect(store.removeMissing('claude', new Set()).removed).toEqual(['c1'])
      expect(store.allSessions().map((s) => s.sessionId)).toEqual(['a1'])
      expect(store.removeMissing('antigravity', new Set()).removed).toEqual(['a1'])
    })

    it("an upsert never changes a row's provider", () => {
      store.syncProject(project('/p'))
      store.syncSessions('/p', [{ ...meta('x', '/p'), provider: 'antigravity' }])
      store.syncSessions('/p', [meta('x', '/p', { title: 'Claude took it' })])
      expect(store.getSession('x')).toMatchObject({ provider: 'antigravity', title: 'Title x' })
      store.syncAll([{ info: project('/p'), metas: [{ ...meta('x', '/p', { title: 'mine' }), provider: 'antigravity' }] }])
      expect(store.getSession('x')?.title).toBe('mine')
    })
  })
})

/** The schema of version 1, frozen: what a database on a person's disk holds today. */
const V1_SCHEMA = `
  CREATE TABLE project (path TEXT PRIMARY KEY, repo_root TEXT, is_worktree INTEGER NOT NULL DEFAULT 0, branch TEXT,
    exists_flag INTEGER NOT NULL DEFAULT 1, auto_import INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE session (session_id TEXT PRIMARY KEY, project_path TEXT NOT NULL REFERENCES project(path), title TEXT,
    custom_title TEXT, note TEXT, cwd_override TEXT, first_prompt TEXT, cwd TEXT, git_branch TEXT, started_at_ms INTEGER,
    last_active_ms INTEGER, message_count INTEGER, file_path TEXT NOT NULL, file_mtime_ms INTEGER NOT NULL,
    file_size INTEGER NOT NULL, imported INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE session_account (session_id TEXT PRIMARY KEY, account_id TEXT NOT NULL);
  PRAGMA user_version = 1;
`

function makeV1(path: string): void {
  const db = new Database(path)
  db.exec(V1_SCHEMA)
  db.prepare('INSERT INTO project (path) VALUES (?)').run('/p')
  const add = db.prepare("INSERT INTO session (session_id, project_path, note, file_path, file_mtime_ms, file_size, imported) VALUES (?, '/p', ?, ?, 1, 1, 1)")
  add.run('s1', 'mine', '/p/s1.jsonl')
  add.run('s2', null, '/p/s2.jsonl')
  db.close()
}

function dump(path: string): unknown {
  const db = new Database(path)
  const out = {
    version: db.pragma('user_version', { simple: true }),
    columns: db.prepare('PRAGMA table_info(session)').all(),
    rows: db.prepare('SELECT * FROM session ORDER BY session_id').all(),
    tables: db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all(),
  }
  db.close()
  return out
}
