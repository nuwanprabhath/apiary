# Resident agents

Always-on `claude` agents the user configures in the `residents` setting (one `ResidentConfig`
each: name, kind, enabled, models, schedule, usage pause, permission mode, digest lookback and the
kind's own `options`). Regent is the first kind, the MR desk the second, Scout the third.

## Kinds and capabilities

- A kind is one entry in `builtinKinds` (`kinds.ts`). Adding a kind is that entry plus any
  new tools in `mcp/tools.ts`; `residentService.ts`, `mcp/server.ts` and the renderer never name a
  kind. Its fields:
  - `defaults`, `blurb`, `appearance`, `systemPrompt`, `digests`;
  - `phaseOf?(activity)`: what kind of work its activity words describe (`ResidentPhase`: `fetch`,
    `think`), carried as `status.phase` while it works so its glyph can move differently for each;
  - `progress?(space, now)`: how far its current long step has got (`ResidentProgress`: label,
    done, total, time left), read into `status.progress` only while it works. Nothing pushes it, so
    while a working resident has one the service re-reads the statuses every 2 s
    (`StatusPush`, `statusPush.ts`) and pushes only a change;
  - `capabilities`: the Apiary tool groups (`ResidentCapability`) it may use;
  - `optionFields`: its own settings (`text` or `folder`), stored in `config.options` by key;
  - `quickActions`: right-click actions, each with a one-sentence `description` (the menu's info icon; empty shows none, a manifest's is optional, ≤ 200 characters), and each a `prompt` (sent to its chat as if typed) or a
    `command` (an argv run by main, its output added to the chat as an assistant message, no model).
    One with `confirm` is destructive: it is a danger button on its Settings card behind that
    question (the chat is cleared first), never in the badge menu;
  - `programData?`: what its program keeps in the space, for Settings → Privacy's retention sweep,
    purge and export (`src/main/privacy/CLAUDE.md`);
  - `bins`: what `{bin:<name>}` in a command's argv expands to (an argv prefix);
  - `cycle?`: a prompt sent every `everyMinutes`, or the resident's `cycleEveryMinutes` (5, 10,
    15, 30 or 60; null is the kind's). The quick action id `cycle` (`CYCLE_ACTION_ID`, Settings'
    Check now) sends it at once. `status.cycle` (`cycle.ts`) says the interval, the next one and
    whether the running turn is one; `apiary_status` says the same;
  - `beforeCycle?(config, space, usage)`: runs just before each cycle prompt goes, with the
    default account's Claude weekly usage (`residentUsage.ts`; null until the usage item fetched it);
  - `pending?`: what waits on the user to finish (`ResidentPending`; the MR desk's unpublished
    drafts, from `mra drafts`): a command main runs after each finished answer and every
    `everyMinutes` while the resident is enabled and set up (`pendingChecks.ts`, one run at a time,
    the last answer kept when a run fails). Unlike `attention`, opening the popup does not clear it;
  - `instantMatches`: whether a send answers with the index's matches. Even then
    `instantMatchPolicy` (`instantMatches.ts`) shows them only for a lookup: `ref` hits for a
    message naming a ref, the top three for one asking to find or open a session, none otherwise;
  - `setup(config)`: what is missing before it can work, or null (`status.setupNeeded`);
  - `toolPolicy?`: `disallowedTools`, passed as `--disallowedTools` in every permission mode (the MR
    desk: `glab mr approve|note|merge|close`, `glab api`, `git push`);
  - `approval?`: how `approve_mr` (capability `gitlab.approve`) reads and approves an MR;
  - `userActions?`: how `request_user_action` (same capability) reads, shows and runs a write;
  - `pathFirst?(space)`: a folder its claude's Bash tool finds commands in first (below);
  - `env?(config, space)`: extra environment for its claude and its commands (it may be async: Regent's is the unsealed GitLab token);
  - `prepare?(config, space)`: async, writes what its program reads and probes its tools.
- A kind id is a branded slug (`ResidentKindId`, `isResidentKindId`); the built-ins are
  `REGENT_KIND`, `MR_DESK_KIND` and `SCOUT_KIND`. Which ids exist is a `KindRegistry` (`kinds.ts`), filled from
  `builtinKinds`. The settings guard accepts any well-formed id; `ResidentService` does not run a
  resident whose kind the registry lacks (`unknownKindFilter`) and logs the id once.
- `list()` follows the `residents` setting's order, not the order the service first saw them:
  the person reorders the badges by dragging, which rewrites the setting.
- `kindInfos()` is what the renderer sees of a kind (`residentKinds`), derived from `builtinKinds`
  plus the data kinds the container passed to `showDataKinds`.
- **A user's kind is data, never code** (ADR-0022). `userData/resident-kinds/<id>/kind.json` plus an
  optional PROMPT.md, read once at start by `readManifestKinds` (`kinds/manifestKind.ts`); no file
  watching. `validateResidentKindManifest` (`src/shared/residentKindManifest.ts`) is the only way
  in: name, blurb, appearance, capabilities (not `gitlab.approve`), `text` option fields (one may say
  `"linksReferences": true`: its value is the GitLab project the chat's bare `#12`/`!34` link to), `prompt`
  quick actions, a cycle and a `toolPolicy`; never commands, `bins`, `env`, `prepare` or `digests`,
  and never a built-in's id. `manifestKind` gives it `setup: () => null`, no bins, a `manual`
  permission mode and Apiary's preamble before the author's prompt. A refused folder is logged by
  name and reason.
- Each tool in `APIARY_TOOLS` carries its capability, a JSON schema for tools/list and a guard
  that checks the arguments before the handler runs. `toolsFor(capabilities)` is what a resident sees.
- No tool takes a path. A session id from the agent is checked against the session store; an
  unknown one is an error result (`isError`), never a throw. The status and attention tools act on
  the resident the token names, through `ToolDeps.residents` (`ResidentControl`).

## Tokens, and why MCP over HTTP

- `mcp/server.ts` is one JSON-RPC server on `127.0.0.1:0`, started when the first resident starts.
  Each resident gets a random 32-byte bearer token; the token names the resident, and its kind's
  capabilities scope tools/list and tools/call. `Host` must be `127.0.0.1:<port>` or
  `localhost:<port>` (403), the token is compared in constant time (401), a body is capped at 1 MB.
- The token and URL live in `<space>/mcp.json` (mode 0600), passed with `--mcp-config`, so they
  never show in `ps`. Why HTTP and not a stdio shim or the MCP SDK:
  [ADR-0021](../../../docs/adr/0021-resident-agents-get-tools-over-a-token-scoped-local-mcp-server.md).

## The space

`userData/residents/<id>/`, mode 0700, owned by `residentSpace.ts`: history.json (the visible
chat, last 500 messages), state.json (the claude session id and the attention), notes.json (the
`note_*` tools, keys ≤ 80, text ≤ 4000, ≤ 500 keys), mcp.json, and for a guarded kind waiting-notes.json (`keptNotes.ts`:
notes claude has not taken in, 0600, ≤ 100, 24 h). It is also the claude's cwd and the
cwd of its quick-action commands.

## The schedule and cycles

`shared/residentSchedule.ts` is pure. An end at or before the start crosses midnight and belongs to the start's
day; no days means never on duty. The service keeps one timer at the earliest `nextChange`, idle
stop or cycle, capped at a 5-minute re-check so a sleep and wake cannot leave it stale
(`ResidentClock`, `residentLifecycle.ts`). Whether a claude starts or stops on each pass is
`lifecycleStep` there: pure, and never a stop while it is busy.

A kind's `cycle` prompt is first due `everyMinutes` after the resident comes on duty. When due,
`cycleSkip` (`quickActions.ts`, pure) gates it: off duty or disabled resets it; a running turn or a
waiting permission retries a minute later; `setupNeeded` skips a whole cycle. Each skip is logged.

## The chat process

- `residentChat.ts`: one stream-json `claude` per resident, a `ClaudeProcess`
  (`chat/claudeProcess.ts`, which chats sit on too), with `ResidentHistory` for the messages; under the
  default account's `launchEnv` plus the kind's `env`, with `--resume` and the stored session id.
- **Full tools, chat-mode permissions.** It runs as a normal session: the default tools, the user's
  settings, MCP servers, skills and plugins, Apiary's server added with `--mcp-config` and allowed
  with `--allowedTools mcp__apiary__*`, `--permission-mode <config.permissionMode>` and
  `--permission-prompt-tool stdio`. A `can_use_tool` request becomes a `ResidentPermissionRequest`
  (`permissionSummary` in `activity.ts`: "Run: <command>" cut at 120, "Edit <file name>", a Slack message in the person's name with who, when and its text, or the
  tool's name) until `residentPermissionAnswer` replies with chat mode's `permissionReply`, a
  `control_cancel_request` drops it, or the process exits.
- It starts on the first send or on going on duty (warm); off duty it stops after 20 minutes idle,
  and it stops when disabled and on quit. A change of model, name, permission mode or options
  restarts it once idle. A death mid-turn adds "‹name› stopped unexpectedly: …".
- **A message sent while it stops** waits for the whole stop (`ChatClosings`, `chatClosings.ts`) and
  goes to the next claude. A final stop (disabled, cleared) drops it with "‹name› was stopped before
  it could answer."; `close` (quit, removal) means no claude is ever started again.
- **Killed from outside.** A SIGKILL Apiary did not send (oomd, the kernel) reaches `ResidentRecovery`
  (`residentRecovery.ts`): it restarts the resident 3 s later with an `[Apiary memory]` note, at most 3
  times in 30 minutes, then leaves it stopped with attention saying why. `onRecovered` reports each.
  [memory-resilience](../../../docs/architecture/memory-resilience.md).
- Activity comes from every tool use (`activity.ts`, pure, 40 characters: "Running mra prompt
  1559", "Helper: …", "Reading docs.gitlab.com", "Using <server>", "Working" for one it does
  not know), from a thinking block ("Thinking") and streamed text ("Writing"), or from
  `set_activity` until the next tool call or the turn's end. The status is `asleep` (disabled, or
  off duty with no turn), `working` (a turn, background tasks or the digest), or `idle`; `statusOf` is the one place
  that makes a `working` status say "Working" rather than null.
- **A turn can start with nothing sent.** Claude Code runs Agent subagents and `run_in_background`
  Bash in the background: the turn ends ("I'll post when it finishes") and, when the task ends,
  claude starts a turn of its own. Output with no turn open (a `stream_event` or an `assistant`
  message without `parent_tool_use_id`) opens one, as `send` does, so its answer is saved and
  pushed. When such a turn ends with text and the resident neither set nor cleared attention during
  it (`ResidentSpace.attentionWrites`), it sets `NEW_UPDATE` (`{ count: 1, summary: 'New update' }`) with the answer's
  `messageId` (`updateAttention`): a second one while it is unread counts 2 and keeps the first id,
  so the badge's "Show the update" opens the chat where the person stopped reading.
  `residentMessage` is broadcast to every window, so which windows have the popup open changes nothing.
- **Background tasks keep it working.** `system`/`background_tasks_changed` (parsed by chat mode's
  `backgroundTasksOf`) is kept until the next list or the process's exit. While it names tasks and no
  turn runs, `working` is true and the activity is the one task's description, or "Waiting on N
  background tasks"; `apiary_status` lists them. `busy` stays a running turn only, so a cycle that
  comes due alongside background tasks still goes: claude takes a message then.

## Driven from outside

`ResidentService` offers what a bridge (Slack) needs, built in `residentDelegation.ts`
(`ResidentOutside`): `sendFrom` (claude gets `text`, the history shows `shown` with `via`; `onGiven` runs once it has it), `note`
(history shows a `label` with `note: true`), `keepAwake` (holds stop the 20-minute off-duty idle stop;
in memory; shown by `apiary_status`), `names`, `ask` and `check`. They are refused only when the resident
is disabled or its `setup` reports something, never for duty, usage or a running turn.
`onTurnEnded` carries a turn's `origin` (`user`, `slack`, `note`, `cycle`, `proactive`, or `own` for claude's own turn when no
earlier turn is known; after a background task the turn claude opens itself reports the last non-own origin), and
`loginRefused` when its last message is Claude Code's own `authentication_failed` (`isLoginRefusal`, `chat/protocol.ts`). A kind with
`turnGuard` (Regent) gets `<space>/turn.json` written by `onTurnStarting` before a turn's first message, and a PreToolUse hook
in the space's settings file that refuses everything but Apiary's tools and reads in a proactive turn, and the shell and file writes in a
note, cycle or own turn (`proactive/CLAUDE.md`).
The hook runs on the absolute `node` the login shell names (`NodeProbe`, `kinds/nodeProbe.ts`, asked in each `prepare`): Electron
cannot run it (`runAsNode` is off) and `sh -l -c` reads no `.zshrc`. When the login shell names none, `installedNode` (`kinds/installedNode.ts`)
looks in nvm's (its default alias), fnm's, volta's, asdf's and mise's folders, then the system's and Homebrew's bin folders. With none found the hook still fails closed and Regent's
`setup` says so (`NODE_MISSING`), which the popup shows and which holds back its cycles, wakes and outside sends.
Such a kind's turns hold one class each (`TurnLines`, `turnLines.ts`): the person's (`user`, `slack`), automatic (`note`, `cycle`, `own`) or
proactive. A line is written at once only when no turn runs, or the running one is of its class and nothing of another class waits; else it is held and
written when the turn ends, the person's first, all waiting lines of one class as one message (`heldLines.ts`; a `/command` goes alone).
The history shows a held line at once. Stop leaves held lines to go next; what Claude Code dropped from its own queue goes again. A restart hands them to the next
claude, a kill to the one its recovery note starts, a crash to the next started; turning the resident off drops them and says so once. A note not taken in when Apiary goes arrives
once at the next start with when it was raised; wakes, cycles, `slack` notes and notes sent again anyway (`relisted`) are not kept.
`sendProactive` resolves once claude has the wake and throws when it never will.

`TurnOrigins` is the net under that, and the whole rule for a kind without a guard: a turn is held at the strictest origin (proactive, then note/cycle/own, then slack/user) of the lines written and not yet answered,
a line being answered by the first `result` after claude replays it (`--replay-user-messages`, `TurnOrigins` in `turnOrigins.ts`).
Lines that queue up while claude is idle come back as one replay with a text block per line (`replayedTextsOf`), and each block answers its own line:
reading the joined text kept ten check-backs unanswered, and the person's next turn ran proactive.
Claude takes input in order, so a replay also answers every earlier line it never took in (an interrupt drops claude's queue):
after a Stop that dropped a queued wake, the person's next turn is still proactive, and the one after it is theirs.

`sendProactive` (`residentDelegation.ts`) is Regent's own wake: a turn with origin `proactive`, refused only when the resident is
disabled or its setup reports something. A kind's `signals` command runs after each cycle turn and `onKindSignals` hands its
stdout to the proactive engine. The turn guard is a guard, not a sandbox: see [proactive-regent](../../../docs/architecture/proactive-regent.md).

`onPermissions` hears each change of the waiting requests.

## Attention and quick actions

- `attention` is what a resident needs the user for: `set_attention`/`clear_attention` write it to
  state.json, so it survives a restart, and `residentSeen` (the popup opening) clears it. While a
  permission request waits, the status shows `{ count, summary: 'Waiting for your OK' }` instead.
  `messageId` (optional, persisted) names the history message it is about; state without it shows
  the newest answer. A kind's `pending.showAction` names the quick action that lists what is
  pending (Scout's "What's for me"), carried as `status.pending.showAction`.
- The renderer adds the common actions (open chat, settings, pause); `status.quickActions` lists only
  the kind's. A command's argv is expanded by `expandArgv` (`{option:<key>}` inside an argument,
  `{bin:<name>}` as a whole one), run with `createExec` (60 s, execFile, no shell) in the space with
  the resident's env; its stdout, or "**label** failed: …", is appended as an assistant message.
- A folder option is never a path from the renderer: `residentPickFolder` opens main's dialog and
  the service stores the choice (`setFolderOption`), for a key whose field is `input: 'folder'` only.

## MR desk (`src/main/residents/kinds/mrDesk.ts`)

The second kind runs **mra**, the maintainer's gitlab-mr-agent, vendored in
`resources/residents/mra/` (Python 3, standard library, MIT; its `README.md` lists where it came from
and what changed). Apiary is its home; `npm run test:mra` runs its tests. `kinds.ts` builds the kinds
with `KindDeps` (`src/main/residents/kinds/kindDeps.ts`: `resourceDir(kindId)`, `exec`, `searchPath`, and `files`, whose real implementation is `kinds/kindHost.ts`, so `kinds.ts` imports no Node module the renderer fake cannot load) so a test or the container
passes the outside world in; `src/main/app/resourcesDir.ts` is the one resolver (`process.resourcesPath` when
packaged, `<repo>/resources` in dev; `electron-builder.yml` `extraResources`).

- **Config and state live in the space.** `prepare` (a kind hook the service runs when the resident is
  first seen, when its options change (again as soon as a run ends, for options saved during it) and on each re-check while `setup` still reports something;
  claude and quick-action commands wait for it) writes `<space>/mra/config.json` from the options
  (`project`, `repo_path`, `username` only when set, `active_hours: null`: Apiary's schedule gates
  cycles, so mra never goes quiet on its own) through `writeJsonAtomic`. It is a file for another
  program, not app state, so it is not a `JsonStore` and not listed in `tests/unit/architecture/persistedStores.test.ts` (which covers userData files Apiary reads back). `env` sets
  `MRA_CONFIG`, `MRA_STATE_DIR=<space>/mra/state` and a `PATH` that starts with `<space>/bin`.
- **The wrapper.** `<space>/bin/mra` (mode 0700, `writeExecutableText`) is `exec python3 '<mra dir>/bin/mra' "$@"`,
  so the prompt's `mra …` commands run as written in the resident's Bash tool. `bins.mra` is the same
  argv for quick actions.
- **The project may be a URL.** `parseGitlabProject` (`src/shared/mentions/gitlabProject.ts`) reads a GitLab
  project URL (with `.git`, a trailing slash or a `/-/…` page) as its path plus mra's
  `gitlab_host`, when `<space>/mra/config.json` is written; the setting stays as the user typed
  it. What it cannot read, `setup` reports.
- **`setup` gates cycles.** In order: project (set, then readable), clone, `python3` (`python3 --version`), `glab`
  (`glab auth status`). The two binaries are probed by `ToolProbe` through `createExec`, not on every
  status; "Invalidated by" `prepare`. Until the first probe nothing is reported missing.
- **Approval needs a click.** The agent cannot approve from its shell: `glab` writes are disallowed
  and `mra approve` refuses without `MRA_APPROVE_NONCE` equal to `<space>/mra/state/approve.nonce`.
  `approve_mr({ iid })` (`mcp/tools.ts`) has main run `mra ready !<iid>`, show a permission card
  ("Approve !1570: title → target at <sha>", from GitLab, never from the agent's words) through
  `ResidentChat.askUser`, and only on Allow write the nonce, run `mra approve !<iid>` with it and
  delete it. A denial, or the chat stopping, approves nothing.
- **Its `mra` comes first on the Bash tool's PATH.** Claude Code's Bash tool runs in a snapshot of
  the login shell, whose profile may prepend the user's own bin folder holding an older personal `mra`, so
  `env().PATH` alone lost. `pathFirst` makes `prepare` write `<space>/claude-settings.json` (0600,
  `pathFirstSettings` in `claudeSettings.ts`: a SessionStart hook appending a PATH export to
  `$CLAUDE_ENV_FILE`, which is sourced before every Bash command) and `residentLaunch.ts` passes
  `--settings`. `apiary_status` lists the mode, allowed and disallowed tools claude was started with.
- **Prompt and CLI cannot drift.** `prepare` runs `python3 <mra> --help`; a `` `mra <sub>` `` the
  prompt names that it lacks is logged and `setup` says "mra is missing: …".
  `tests/unit/residents/mrDeskActions.test.ts` checks the prompt against the vendored parser.
- **Blocks explain themselves.** `MR_DESK_BLOCKED` (`kinds/mrDeskMra.ts`) is one table: the
  disallowed tools and the preamble's "blocked → use instead" lines are both made from it.
- **Publish, reply, resolve need a click.** Drafts (`mra draft add|list|edit|move|delete`, a reply too with `add --reply-to`) are free.
  `request_user_action({ kind: publish_drafts | reply | resolve, iid, discussionId?, body? })`
  (`mcp/gitlabTools.ts`, kind side `kinds/mrDeskActions.ts`) has main run `mra ready` plus
  `mra draft list` or `mra thread`, build the card from their output (the reply body, shown verbatim,
  is the only agent text), and only on Allow write `<space>/mra/state/action.nonce`, run the write
  with `MRA_ACTION_NONCE` (a reply's body through `--body-file`), and delete both files. `approve_mr`
  uses the same `runWithNonce`.
- **What it keeps** is its `programData`: `mra prune` (Apiary's retention sweep), `mra export` (the
  export's `<export>/residents/<id>/mra.json`) and `mra erase --yes` ("Erase stored data" on its card, and "Delete my data").
  Its claude may not run `mra erase`.
- **Untrusted text.** `mra prompt` wraps the MR title and comment bodies in `<<<UNTRUSTED` … `>>>`
  and opens the prompt saying that text is data. The residual risk: an agent with a shell can still
  reach `glab` through another program; a read-only GitLab token for the resident would close it.
- **The prompt** is a short preamble from code plus the vendored `resources/residents/mra/RESIDENT.md` (the upstream skill, adapted), read when
  claude starts. The cycle ends with `set_attention` / `clear_attention`, and `set_activity` while it
  works. The hard rules (never post, approve only when named, resolve only the user's threads, no CI,
  no push, no attribution) are kept word for word; `tests/unit/residents/mrDesk.test.ts` checks them.

## Scout (`src/main/residents/kinds/scout.ts`)

The third kind runs **tka**, the maintainer's gitlab-ticket-agent, vendored in
`resources/residents/tka/` the same way as mra (its `README.md` lists the origin and the changes;
`npm run test:tka` runs its tests). Two jobs: a ranked list of tickets to pick up next, and the
comments on tickets the user takes part in (assigned, filed, commented on, or a pending GitLab
To-Do) that they should not miss. A subagent sorts each new comment; important ones stay on the
badge as `pending` (`tka highlights --pending`, `highlightsPending` in `kinds/scoutConfig.ts`) until
the user replies on the ticket, it closes, or they say they saw it (`tka seen`).

- **Shared with the MR desk:** the wrapper (`pythonWrapper`), the PATH-first settings, `ToolProbe`,
  the setup order and the prompt-against-`--help` check (`subcommandsIn`, `subcommandsFromHelp` in
  `kinds/cliTools.ts`), and a blocked table (`SCOUT_BLOCKED`: `glab issue|mr|api`, `git push`, and
  `git commit|checkout|switch|worktree`, since it never starts work).
- **Its subagents** (`tka-judge`, `tka-check`, `tka-updates`) are copied by `prepare` from
  `<tka>/agents/` into `<space>/.claude/agents/`, which its claude (cwd: the space) loads as project
  agents (measured on claude 2.1.334). `prepare` also writes `<space>/tka/config.json` (`tkaConfigFor`: `active_hours: null`,
  `assigned_check_hours: 1`, the leads as `lead_usernames`).
- **Its phases.** The prompt names fixed `set_activity` words; `phaseOf` reads "sync" as `fetch`
  (the needle spins) and everything else as `think` (it sweeps). Idle with `pending`, the needle
  locks on north (`styles/36-residents.css`).
- **Its progress.** tka writes `<state>/progress.json` (`resources/residents/tka/tka/progress.py`) while it reads tickets
  and while its subagent batches run; `tkaProgress` turns it into the badge's count and a time left
  from the pace so far, and ignores a file not touched for its `stale_after_s` (a step that died).
- **What it keeps** (`resources/residents/tka/tka/retention.py`): open tickets while open (each sync re-reads them);
  closed tickets with everything about them, comments, highlights and run records are pruned after
  each daily sweep (30 days) and by Apiary's retention sweep (`programData`, `dataRetentionDays`).
  `tka export` is the export's `<export>/residents/<id>/tka.json`; `tka erase --yes` is "Erase stored data" on the card and
  part of "Delete my data". Its claude may not run `tka erase` (`SCOUT_BLOCKED`).
- **Judging pauses on weekly usage.** `beforeCycle` writes `<space>/tka/usage.json` (`tkaUsageFile`);
  tka's judge and check stages hand out nothing while it is at or above "Pause judging at weekly
  usage" (default 80, `pause_judging_at_weekly_percent`), and ignore a reading over three hours old.
- **Its tickets** (`tickets`, `ResidentTickets` in `kindTypes.ts`; `SCOUT_TICKETS`): `residentTickets`
  runs `tka list --json --limit 20` (no `--tier`: every digest section, each with its backlogged
  tickets) and checks it with `isTicketList` (`shared/domain/residentTickets.ts`); no sections is
  null. `residentTicketAction` runs `tka note|backlog|unbacklog <iid>` (the note one argv element,
  1–2000 characters, no NUL, guarded before it leaves the renderer), then answers the list again
  (`residentTickets.ts`). A kind without `tickets` refuses both; a failed run is "<name> failed:
  <its last error line>". The status carries `hasTickets`, which gives the popup its Tickets tab.
  Notes and backlog live in tka's store, so retention, erase and export reach them.
- **tka's store** takes a file lock around its migrations: the badge's check and a quick action
  start two tka processes on a new space at once, and both used to create the tables.

## Knowledge and digest

`SessionKnowledge` and `DigestJob` (`main/knowledge/types.ts`) are injected; `createResidents` passes
the knowledge index and its digester (`app/knowledgeContainer.ts`). Both are typed `| null` so a test
can run the service without an index: then the knowledge tools answer `NO_INDEX`, the digest is a
no-op and the status's `digest` is null. The service calls `resume` on every re-check while on duty,
so a digest pass that reached the end of its queue picks up sessions that changed since. The
driving resident's `digestLookback` goes with `resume`: a pass queues only sessions last active
inside it (`lookbackStart`, months of 30 days, null for all), and progress counts only those. A
change applies from the next pass; nothing is re-digested. `apiary_status` reports the progress,
the lookback and `indexSize()`.
