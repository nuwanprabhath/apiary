# The store, and the cwd override column

Read with root CLAUDE.md; this covers `sessionStore.ts`, `schema.ts`, `providerStore.ts` and `nativeIds.ts`.

The `session` table has a `cwd_override` column (`schema.ts`), set only by `recordSessionMove()`
when a session is dragged onto another worktree — it is how the session's effective working
directory changes without touching the JSONL, which still says where the session actually started.
`toSession()` reads it as `cwd_override ?? cwd`, so an override always wins when present.

**A rescan never writes `cwd_override` or `project_path`.** The scanner's `syncSessions()` upsert
deliberately omits both columns from its column list and its `ON CONFLICT` clause — a rescan can
update everything else about a session but can never touch either column. This has to stay true:
the JSONL's own recorded `cwd` never changes, so if a rescan ever wrote that column again, the next
filesystem scan after a move would quietly revert it back to the original folder.

**The schema is versioned by `PRAGMA user_version`.** A change to an existing table is a numbered
step appended to `MIGRATIONS` in `sessionStore.ts`; version 0 is a database from before versions.
`removeMissing(provider, existingPaths)` deletes the rows of that provider's transcripts that are
gone (and their `session_account`, `session_link`, `session_engine` and `session_native` rows, and projects left empty
that are not `auto_import`), but keeps a row with a note or custom title and returns it in `kept`.

**Providers.** `session.provider` comes from migration step 2, never from `schema.ts`. Every prune,
file stamp and upsert is scoped by it, so an empty scan of one source cannot touch another's rows.
A value this build does not know (a newer Apiary wrote it) stays in the column and is read as
`'unknown'` (`sessionProvider` in `shared/domain/ids.ts`): the session is listed, read, renamed and
removed, and `providers/registry.ts`'s `ofSession` answers null for it, so nothing starts an agent.
Never write `'unknown'` to the column. The other provider reads and tables are in
`providerStore.ts`.

**`session_id` is a UUID Apiary owns.** It is a file name, a tab key and a terminal id. A conversation
whose own id is not a UUID, or is already another agent's session, gets a UUID and a row in
`session_native (provider, native_id, session_id)`; any other keeps its id and has no row. `NativeIds`
is the only store code that knows there are two ids, `providers/agentAdapter.ts` the only code that asks it. A native id is
text from outside: it never names a file. Its rules here hold for every agent; each agent's own pattern is the adapter's.
The row is written when the id is first asked for, before the journal and the session's row, so a crash
between them leaves a row to be used again, never a session whose conversation is not known. The table
is in `schema.ts` with no migration step, so `user_version` stays 2 and v2.0.0 opens the database.
