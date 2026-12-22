# Knowledge

Read with root CLAUDE.md and [src/main/search/CLAUDE.md](../search/CLAUDE.md); this covers what the
residents search: refs, topic digests, and how a question is turned into sessions. Design:
`docs/superpowers/specs/2026-10-30-regent-and-tab-list-design.md` §2.3.

**Refs live in the search DB, digests in their own.** `refs.ts` is pure and free, so its rows
(`refs(session_id, kind, value)`) are written by the search indexer in the same transaction as the
session's chunks and cleared with them; a search rebuild loses nothing it cannot recompute in
seconds. A digest costs the user's quota, so `knowledge.db` (`KnowledgeStore`) is never touched by
a search rebuild; only Settings' re-digest (`Digester.reset`) clears it. A pasted MR or ticket link
becomes the same refs as the `!1175` the transcript wrote (`refsInQuery`), so the lookup is an
exact indexed match and the sidebar search uses it too.

**The digester is incremental by line.** `digested.last_line` is the last transcript line already
read; a grown session is read only after it, and a session whose file size equals `digested.size`
is skipped without being opened. Progress is recorded after every window (about 40k characters of
user and assistant text, tool names only), with `size` 0 until the whole file is done, so a pause
or a crash costs one window and the next pass resumes from `last_line`. Newest sessions first, and
only those last active inside `resume`'s `lookback` (null: all), which also bounds `progress().total`. One
model call at a time; `shouldPause()` is checked before each call and re-checked every minute while
true. A failed session gets `failed_at` and is not retried for 24 hours. `resume` is a no-op while
a pass runs, and the pass ends when the queue does: the schedule calls `resume` again.

**Exclusions.** A session whose `cwd` is inside the residents folder (`ContainerPaths.residentsDir`) is a resident's own chat and
is never digested or listed as a result of digesting; otherwise a resident would index itself.

**The account rule.** The digest call is a `claude` Apiary starts, so it runs under the account
the session ran under (`DigestableSession.accountId`, filled by `createKnowledge` from
`accounts.accountOf`, passed to `accounts.launchEnv` as the one-shot's `env`): a session's text is
sent to the model only as its own account, and the usage it spends is that account's. Residents
see only sessions of the account they run under (`createResidents` filters `ToolDeps.session` and
the knowledge lookups). See `tests/unit/architecture/claudeStartsWithAccount.test.ts`.

**Ranking** (`KnowledgeService.find`): exact refs, then digest topics, then transcript text, then
titles, branches and folders; a session appears once, at its best tier. Every query goes through
`toMatchQuery`. Topics are the one place a no-match query is retried with OR between the words,
because a person describes a topic in words only some of which the digest used.

**`read` never holds the file** (`readWindow.ts`). The tail reads backwards in 1 MB steps until the
rendered lines held reach `maxChars` (a line cut by a step's start is completed by the next step); the
line numbers come from `countNewlines` over the bytes before it, counted and not held. A query is one
forward pass keeping the best `BEST_MATCHES` lines with their context (`BestWindows`; a tie goes to the
later line), and a topic stops reading at its last line. `fromLine` reads forward and ends with the line to
read on from (a line cut short is read again, unless it alone filled the read). `lastAnswer` (`lastAnswer.ts`)
is the last assistant text with its line breaks, paged by character `offset`: a long final answer is read
whole across calls, and a proactive turn's output stays under what the owner's hooks archive.

**`jobs`** lists what a session runs besides its turns: the CronCreate jobs its transcript made and no
CronDelete removed (`scheduledJobs.ts`, the id from the result's `toolUseResult`, decoded by `decodeEntry`),
and its running background tasks (`TranscriptService.backgroundTaskList`). Regent reads it with `session_jobs`.
`ScheduledJobReader` keeps each transcript's jobs between calls and reads only what the file gained, because the
work log (`main/continuity/`) asks every 10 s through `liveJobs`, which leaves out a one-shot whose time passed
(`cronTime.ts`) and a recurring session job over 7 days old. `lastKnownJobs` never reads the file.

**`resumeFacts`** (`resumeFacts.ts`) is what a resident is told before it resumes a session: age, size and
branch. It reads only the transcript's last 256 KB, because a search asks for it per hit; the size falls
back to the store's message count or file size. The folder's branch comes from the cached `WorktreeResolver`.
