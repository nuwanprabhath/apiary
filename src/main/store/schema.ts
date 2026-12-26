export const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 2000;

CREATE TABLE IF NOT EXISTS project (
  path         TEXT PRIMARY KEY,
  repo_root    TEXT,
  is_worktree  INTEGER NOT NULL DEFAULT 0,
  branch       TEXT,
  exists_flag  INTEGER NOT NULL DEFAULT 1,
  auto_import  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS session (
  session_id       TEXT PRIMARY KEY,
  project_path     TEXT NOT NULL REFERENCES project(path),
  title            TEXT,
  custom_title     TEXT,
  cwd_override     TEXT,
  first_prompt     TEXT,
  cwd              TEXT,
  git_branch       TEXT,
  started_at_ms    INTEGER,
  last_active_ms   INTEGER,
  message_count    INTEGER,
  file_path        TEXT NOT NULL,
  file_mtime_ms    INTEGER NOT NULL,
  file_size        INTEGER NOT NULL,
  imported         INTEGER NOT NULL DEFAULT 0,
  archived         INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS session_by_project ON session(project_path);
CREATE INDEX IF NOT EXISTS session_by_imported ON session(imported, archived);

-- No foreign key: a session started in an account is recorded before its file is scanned.
CREATE TABLE IF NOT EXISTS session_account (
  session_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL
);

-- The same for these two (\`store/providerStore.ts\`). \`session.provider\` is added by migration step 2, not here.
CREATE TABLE IF NOT EXISTS session_link (
  session_id      TEXT PRIMARY KEY,
  from_session_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session_engine (
  session_id      TEXT PRIMARY KEY,
  needs_load      INTEGER NOT NULL DEFAULT 1,
  model           TEXT,
  effort          TEXT,
  permission_mode TEXT
);

-- Only a session whose provider calls it something else (\`store/nativeIds.ts\`). Written before the session's own row.
CREATE TABLE IF NOT EXISTS session_native (
  provider   TEXT NOT NULL,
  native_id  TEXT NOT NULL,
  session_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY (provider, native_id)
);
`
