# src/main/privacy: strict mode, retention, purge and export

Read with root CLAUDE.md. Spec: `docs/reviews/gdpr-compliance-review.md` §3.

- `privacyGate.ts`: the one question every background feature asks before sending data off the machine.
- `retentionSweeper.ts`: enforces `dataRetentionDays` (and 24 hours for Slack awaiting) at start
  after 60 s, then every 24 h, strict mode or not. Each step is isolated; only counts are logged.
- `purgeService.ts`: `PurgeRequest` item by item, each failure in `PurgeResult.failed`, bytes measured
  before and after.
- Journals of non-Claude conversations (`journals/<provider>/`, written by `main/providers/journal/journal.ts`)
  are one of the purge targets and are copied by the export; see [docs/architecture/providers.md](../../../docs/architecture/providers.md).
- `exportService.ts`: `apiary-export-<date>/` in a folder main's dialog picked; files 0600, folders 0700, no token.
- Wiring: `app/privacyContainer.ts` (gate, service) and `app/privacyTargetsContainer.ts` (builds the
  three above over the container's stores and hands them to `privacy.attach`); `index.ts` starts
  the sweeper with `privacy.startSweeper()`.

## Never touch the Claude config root

Nothing here deletes or rewrites anything under `~/.claude` or `CLAUDE_CONFIG_DIR`: those are the
user's transcripts, Claude Code's, not Apiary's. Every purge target is checked with
`realPathInside(userData, path)` and refused when it leads outside (a symlink included);
`tests/unit/privacy/purgeService.test.ts` plants a sentinel under a fake config root and checks it survives.

## A new store

A new userData store that holds personal data joins both:

- **the sweeper**: a step in `SWEEP_STEPS` and `steps()` with an injected port (`pruneOlderThan`-style,
  returning a count), wired in `privacyTargetsContainer.ts`;
- **the purge**: a key in `PurgeRequest` (`shared/domain/privacy.ts`), and its `PurgeTarget` (the
  paths it empties, and the owning store's own clear) in `privacyTargetsContainer.ts`;
- and the export, when the person would want a copy of it.

## Proactive Regent's data

- Purge `proactiveData` calls `ProactiveService.forgetAll`, which sets the named personal collections on a copy of
  the stored data (offers, evidence, goals, check-backs, activity, routine runs, the agent token; `ProactiveStore.clearAll`),
  clears the token through `AgentToken`, resets rules, routines and status commands to their defaults, and the purge target then calls
  `Engine.quiet()`. Every other key keeps its value: `investigations` (the read-only marks, which only hold session ids) and
  any key the store does not know. A test makes real marks and sees them survive and still launch restricted.
- `deleteRecentSlackPosts` on a purge request deletes the Slack posts of offers newer than 7 days (the constant is in
  `proactive/proactiveRights.ts`, so a request cannot widen it), before the items, since it reads them from the offers.
  Only the user's click in the withdraw dialog sends it. A failure is `failed: [{ item: 'slackPosts' }]`, and `privacyRevoke`
  returns the purge result so the dialog can say the posts stayed up.
- Export adds `proactive/` (the token left out). The sweeper's `proactiveData` step is the store's own
  compaction at the retention in force.
- Withdrawing (or strict mode taking away) any proactive consent withdraws every live offer and `Engine.quiet()`
  stops its timers (`watchProactiveConsent`, wired in `privacyTargetsContainer.ts`).

## Regent's watches and messages

Their one file (`desk/regentRecordStore.ts`) is pruned by the sweeper's `regentSessions` step, purged with the
resident chats, and exported as it is.

## Known gaps

- Slack `awaiting` lives in `slack/slackStore.ts`; the sweeper's step is `skipped` (the bridge
  drops entries older than a day on each poll).

## Residents

- History is pruned through `ResidentService.pruneHistoryOlderThan`, which prunes the running chat's
  in-memory copy and saves it, so the next write cannot bring an entry back.
- An orphan `residents/<id>/` goes only after nothing in it changed for 7 days (newest mtime, by `lstat`).
- What a kind's own program keeps (the MR desk's `<space>/mra/state`, Scout's `<space>/tka/state`) is its `programData` (`ResidentKind`): the
  sweeper's `residentProgramData` step has the program prune to `dataRetentionDays`, the purge has it
  erase and then empties its `dirs` (confined to the space) even when it could not run, and the
  export writes its `exportFile`. Reached through `ResidentService.programData`
  (`residents/residentProgramData.ts`).

## Proactive Regent

Five features (`proactiveRegent`, `proactiveSlack`, `gitlabWatching`, `presenceDetection`, `learningFromActions`) each have a
consent and a gated start site. A purge clears the proactive collections by name and never replaces the main proactive file;
investigation marks there are a safety restriction, hold only session ids, and survive it. See
[proactive-regent](../../../docs/architecture/proactive-regent.md).
