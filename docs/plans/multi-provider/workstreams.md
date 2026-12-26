# Workstream briefs

Part of [the multi-provider plan](../multi-provider-architecture.md). An agent reads: sections 2, 4, 5 and
the parts of 6 to 8 its brief names, this page's shared part, its own brief, and its files in
[ownership.md](ownership.md). That table is the full, exact list of files. A brief names only the main ones.

## Shared by every stream

**Start** (the lead runs this from the main checkout; `<id>` in lower case):

```sh
git worktree add .worktrees/mp-<id> -b mp/<id> feat/multi-provider-support
ln -s ../../node_modules .worktrees/mp-<id>/node_modules
APIARY_BASE_REF=feat/multi-provider-support AGENT_REPORT=<run-dir>/MP-<ID>-report.md \
  scripts/agents/run-agent.sh <run-dir> MP-<ID> <haiku|sonnet>
```

The script lower-cases `MP-<ID>` to find the worktree. Haiku means `claude-haiku-5-5 --effort max`; Sonnet
means `claude-sonnet-5-5 --effort low`. A stream starts only when the wave before it is merged.

**Must not touch:** any file the table gives to another stream or to nobody; `package.json`,
`CHANGELOG.md`, baselines and allow lists not listed as yours. Never weaken a test. If one breaks outside your
files, stop and report it.

**Never** run a real `claude`, `agy` or `codex`. Use the fakes. What another stream of your wave builds, you replace with a stub of
its interface in your tests; stream J proves the parts together.

**Done means:** every numbered requirement has a test that failed before the code; typecheck, lint, your
tests and the Stop hook pass; all is committed; the report is written. A Claude-only user sees no change.

**Guards most streams meet:**

| Guard | How to satisfy it |
| --- | --- |
| Code size: 400 lines, 16,000 characters | Put new logic in a new file you own. Do not raise the allow list |
| `lint:arch` (`MAIN_EDGES`) | The edges of W1.4. `providers/` never imports `chat/`, `sessions/` or `store/`: parts from there are passed in by `app/` |
| `lint:dead` (knip) | Every export needs a user. A test counts as one |
| `perIdState`, `errorBoundaries`, `looseGuards` | Their messages say what to do; follow them |
| UI review | Every new state in a `*.ui.test.tsx` scenario at 620, 900 and 1400 px |

---

## W1: foundation (serial, one owner, six steps)

**Goal.** Every shared type, table, setting, channel, seam and fake exists, and Apiary behaves as before.
**Model.** Step 1 Haiku, steps 2–6 Sonnet, a fresh session for each step. **Worktree.** One, `mp-w1`; the lead merges after each step, so each step
must typecheck alone. **Input.** The plan, and the experiment samples for step 6.

### W1.1 Split the contract

1. `contract.ts` becomes a spread of group objects from `src/shared/ipc/contract/*.ts`. Channel names, guards and types do not change.
2. A test compares the sorted list of keys and channel names with the list before the split.
3. `scripts/new.mjs` and the three guard tests read the contract through `tests/unit/architecture/contractText.ts`, which joins the group files. Each guard still fails on a planted bad entry.
4. `contract.ts` ends under 100 lines, and its size exception, if any, is removed.

**Acceptance.** `newGenerator.test.ts`: "adds a channel to the right group file". `contractCoverage.test.ts`: "sees every channel of every group".

### W1.2 Shared types

1. The blocks of 4.1 and 4.2 and `screenProfiles.ts` exist as written. `RELEASED_PROVIDERS` holds only Claude.
2. `foldChatEvent` in `src/shared/chatFold.ts` does what the table in 4.2 says, one test per row, and returns the same object when nothing changed.
3. `SessionNode`, `DiscoveredSession`, `ActiveTabPayload`, `NewSessionInfo` and `ChatState` have their new fields, required. Until W1.3, main fills `provider` with `claude`.
4. `PtySessionInfo.status` can be `waiting`; `drivingContainer.ts` maps it to `null`, as it does for a prompt today. `StatusBarItem` has `provider?` and `short?`.
5. Every file that no longer typechecks is fixed here. They are in the table.

**Acceptance.** `chatFold.test.ts`: one case per event. `providerDomain.test.ts`: "a switch that names another recipient is refused".

### W1.3 Database, sources and journal

1. Migration step 2 adds `provider`; `session_link` and `session_engine` are in `SCHEMA`, behind `store/providerStore.ts`. A version 1 database opens with every row `claude`; opening it twice changes nothing.
2. `removeMissing` and `fileStamps` take a provider. An empty scan of one provider removes no row of another. An upsert never changes a row's provider.
3. `ClaudeProjectsSource` implements `SessionSource`; `SessionCatalog` runs over a list of sources and goes through `readMeta`.
4. An unknown stored provider lists the row and refuses to start it.
5. The journal follows 5.3: mode 0600, valid for `decodeEntry`, one writer, atomic rewrite, title again each turn, a torn last line cut first. The existing scanner, reader and indexer read it unedited.
6. `reconcile` returns `same` for a replay that differs only in ids, times or thinking, and never dates an old message today.
7. The `providerJournals` erase item exists in the types with no control in the dialog yet.

**Acceptance.** `sessionStore.test.ts`: "migrates a version 1 database", "a scan of one provider keeps the other's rows". `journal.test.ts`: "a torn line costs no later message", "a journal over 1 MB keeps its title", "a replay without times keeps the known ones", "the transcript reader reads it back".

**Guards.** `userDataDocumented` (add `journals`), `persistedStores`.

### W1.4 Settings, registry and main seam

1. The two settings of 4.6, both instant. No version bump. A broken entry is repaired without losing the others.
2. The registry as in 4.5. A provider that is off can still be read, and cannot be started. One that is not released reads as `not-available` even when the file switches it on.
3. `APIARY_PREVIEW_PROVIDERS=1` makes every provider with a chat or terminal selectable, and does nothing in a packaged app.
4. `providersContainer.ts` builds three adapters. Antigravity's parts are factories with their final signatures and stub bodies. Codex's adapter has only `null` parts, and its `probe` starts no process.
5. `StatusBarPlugin` has an optional `provider`; the registry stamps it on each item. A stub `antigravityUsage` plugin is registered after Claude's, takes `{ isOn, read, onChanged }`, and shows nothing.
6. `MAIN_EDGES`: `providers` may import `accounts, claude, exec, fs, log, pty, sources, transcript`; `app, chat, ipc, sessions, terminals` may import `providers`; it joins `MAIN_SERVICES`. No other row changes: `driving`, `schedule`, `knowledge`, `claude` and `statusBar` get what they need passed in.
7. A sanctioned rule allows `agy acp` to be started in `acpProcess.ts` only.
8. Root `CLAUDE.md` names `providersContainer.ts` and `docs/architecture/providers.md`, which has an outline for F to fill.

**Acceptance.** `registry.test.ts`: "refuses to start a provider that is off", "a provider that is not released stays off whatever the file says", "a tab's own provider wins over an unknown row". `providerSettings.test.ts`: "a downgraded and upgraded file keeps its values". `codexStub.test.ts`: "starts nothing".

**Guards.** `subsystemDocsMapped`; `claudeStartsWithAccount` (add `src/main/providers` to its folders).

### W1.5 Channels, stores, start arguments and conversation syncing

1. The seven entries of 4.7, their handlers, scopes, fake and contract clauses. Bad arguments are refused on the fake and on the real main.
2. `sessionSwitchProvider` and the note channels reach `ProviderSwitchService` in `sessions/providerSwitch.ts`. Its stub throws "not available". Its dependencies are complete and wired as functions: registry, store, start, stop, send, first answer.
3. `providersStore.ts`: `useProviders()`, `useProviderInfo(id)`, `useSeveralProviders()`. The last is true when a second provider is on or a session of one is open.
4. `providerSwitchStore.ts`: `requestProviderSwitch(sessionId, to)` and `useProviderSwitchRequest()`. E1 calls the first; E2 draws the second.
5. The five start channels take `start?`; without it the call is as today. `SessionDriver.startSession` takes `opts.provider`.
6. `ChatService.startIn(cwd, provider): Promise<NewSessionInfo>` exists. It works for Claude through `startNew` and throws for others until A. `PtyManager.spawn` accepts a provider and a `LoginShellCommand`.
7. `ConversationSync` is complete as in 4.4, tested on a stub provider. `ensureText` starts nothing while a chat, an opening chat or a terminal holds the conversation. `settle` matches by what was unknown when the terminal started; `requireFree` refuses a candidate of an unmatched terminal until it is matched or ended. Its callers are in place: the `discovered`, `importSessions` and transcript handlers and the import timer. For Claude it does nothing and starts nothing. The import dialog waits at most 5 s for a list.
8. `helpersReadAntigravity` and `helpersMayRead` as in 4.8. The function contains the literal `allows('helpersReadAntigravity')`; a lookup through `HELPERS_READ_CONSENT` fails `privacyGated.test.ts`. Settings → Privacy leaves the entry out while its provider is not released.

**Acceptance.** Contract clauses: "a switch that names another recipient is refused", "a note over the limit is refused". `conversationSync.test.ts`: "auto-import adds rows and loads no text", "opening loads text once", "a transcript read during a turn starts nothing", "an import before the first turn still matches the terminal", "a candidate of an unmatched terminal is refused until it ends", "an empty list removes nothing", "two candidates are not guessed". `helperAccess.test.ts`: "a provider that is off is not read even with strict mode off", "asks the gate on every call". `resumeCommand.test.ts` unedited.

**Guards.** `privacyGated`: add the site for `helperAccess.ts`, where the check and the answer are in one function.

### W1.6 ACP client, fakes and badge

1. `acpClient.ts` speaks JSON-RPC over lines: requests, answers, notifications, a timeout per request, a closed pipe, string ids from the agent beside number ids of its own. It does not know agy.
2. Every message passes a guard. A bad one is dropped and logged by kind, never by content. `fs/*` and `terminal/*` are answered "method not found".
3. `fake-agy.mjs` as in 10.1. The fixtures are copies of these files from `.agent-reports/multi-provider/samples/`: the six `acp-*.jsonl` named in the table, `usage.json` and `terminal-idle-working-permission.txt`. Check each for a real name, path, email or id before adding it.
4. The end-to-end harness and contract world point both providers at fakes. With `APIARY_NO_PATH_PROVIDERS=1`, no `PATH` search happens.
5. `agyPrintDenied.test.ts` fails on any code or test that starts `agy` with `-p` or `--print` in a function that does not pass `agentMode: ""` and deny rules through `--settings`.
6. `ProviderBadge.tsx` draws the letters and outline of 8.2 in the text colour, at a fixed size, with the label as its accessible name.
7. ADR 0029 records D1 to D6, D8, D12, D21 and D22.

**Acceptance.** `acpClient.test.ts`: "an agent's id 1 is not our id 1", "a closed pipe fails every open request". `fakeAgy.test.ts`: "replays every recorded sample as valid ACP". `providerBadge.test.tsx`: "each provider differs with colour removed".

---

## A: Claude behind the adapter (Wave 2a, alone)

**Goal.** Claude runs only through `ClaudeAdapter`, with no change anyone can see, and every start in main goes
through the registry. **Model.** Sonnet. **Read.** 4.3, 6.1.
**Relies on.** `ProviderAdapter`, `ProviderLaunch`, `ProviderChat`, `ChatEngine`, `HandoverWriter`, `ProviderRegistry`, `ConversationSync`.

1. `ClaudeAdapter` fills `launch`, `chat`, `accounts`, `oneShot` and `handover`. The old direct path is removed in the same branch. A login stays direct in `TerminalService`.
2. Every Claude command line and environment is the same, byte for byte. `resumeCommand.test.ts`, `launchFlags.test.ts` and `claudeStartsWithPlaybooks.test.ts` stay unedited. For the last, each function in `claudeLaunch.ts` and `claudeChat.ts` that calls a builder starts with `const { extra, ...rest } = request`.
3. `ChatManager.start` stays synchronous: `has()` and `state()` see the chat as soon as it returns. It keeps each chat's launch, and the limits callback reaches the usage plugin as today.
4. A provider with `create` starts through it. Until it resolves nobody has the id. A quit during that time leaves no process.
5. `ChatService.startIn` works for each provider with a chat. The row and tab exist when it returns.
6. `TerminalService` gets its launch from the adapter. `account` is `null`, and `playbooks.prepare` is skipped, for a provider without them.
7. No `CLAUDE_*` or `ANTHROPIC_*` value Apiary holds reaches another provider's process.
8. Opening a chat ends that session's terminal, and the reverse, for every provider. A start on a known session calls `markUsedInTerminal`, a new one `terminalStarting`. `heldElsewhere` and `requireFree` refuse both, before anything is ended. `requireFree` lets a session through once its new terminal is matched, so opening it must also end the terminal whose `ConversationSync.terminalSession` is that session; until then two surfaces hold one conversation. Test both directions with a matched `new:` terminal.
9. Reaping, isolation and the Ctrl+Z guard ask the provider. Claude's pid list is used for Claude only.
10. `/btw`, `/rename`, `/login`, `/mcp` and playbooks refuse with a plain sentence when the capability is `false`. A `LaunchPolicy` on a provider that cannot enforce it refuses the start.
11. A model from another provider's list is not sent. Any other model id works as today.
12. `claudeHandover.ts` writes the note as 8.3 says: the `/btw` way, no tools, 60 seconds, the `AbortSignal` kills the process. A usage limit, a sign-in problem and a timeout each give their own `HandoverFailure`. The session file is unchanged afterwards.

**Acceptance.** `chatManager.test.ts`: "a chat is seen as running before start returns". `terminalService.test.ts`: "no terminal starts on a session whose chat is opening", "known conversations are noted before the process starts". `chatService.test.ts`: "a chat does not open on an unmatched terminal's candidate". `claudeStartsWithPlaybooks.test.ts` unedited. `claudeLaunch.test.ts`: "another provider gets no Claude value". `claudeHandover.test.ts`: "leaves the session file as it was", "a usage limit is reported as a limit".

---

## B1: Antigravity chat and conversations (Wave 2b)

**Goal.** `agy acp` as a `ChatEngine`, and as `ProviderConversations`. **Model.** Sonnet. **Read.** 4.2 to 4.4, 6.2.
**Relies on.** `AcpClient`, `NormalizedChatEvent`, `foldChatEvent`, `SessionJournal`, `EngineState`, `ProviderRegistry.report`, the recorded samples.

1. The four mapping tables of 6.2 hold, one test per row, including "any other kind" and a `tool_call` that arrives finished.
2. An existing chat opens with load and `reconcile`. Then model, effort and mode are sent again, before any prompt.
3. A turn ends only when its last open prompt settles.
4. Stop ends the turn within 5 seconds even if agy is silent. An open card closes.
5. A denied turn ends as `denied`. No "Always allow" is offered without that option. A permission never becomes wider than the button pressed.
6. Single-choice questions reach the question card. A choice and a typed answer both arrive in agy's own fields. A richer form is declined and shown in the chat.
7. `quiet` is sent after 20 s without an update, never while a tool runs or a card is open, and cleared by the next update.
8. Finished items go to the journal in order. `needsLoad` is set during a turn.
9. `initialize` narrows the capabilities and never widens them. `-32000` reports `signed-out`; `-32002` follows step 6 of 6.2.
10. The engine satisfies every method of `ChatEngine`; those agy lacks do nothing and are hidden by capability.
11. `list` and `load` use a short-lived process and never run while the provider is off.

**Acceptance.** `antigravityEngine.test.ts`: "a message mid-turn does not end the turn", "503 silence shows and clears", "stop during silence", "the stored model and mode are sent after a load". `acpForms.test.ts`: "red or blue with a typed answer". `antigravityConversations.test.ts`: "a load after a lost turn".

## B2: Antigravity terminal, screen and usage (Wave 2b)

**Goal.** Starting and reading agy's terminal, and its usage meter. **Model.** Sonnet. **Read.** 6.2, 8.6.
**Relies on.** `ProviderLaunch`, `ScreenProfile`, `ProviderUsage`, `StatusBarPlugin.provider`, the recorded samples.

1. `probe` finds the program from settings, else the login shell (never when `AntigravityAdapterDeps.searchPath` is false: "not found"), and runs `agy --version` only.
2. New and resumed terminals use the commands in 6.2, as program and flags, never a shell string, with no `--settings`.
3. The screen profile gives the state in the table of 6.2 for every recorded screen. A message of the person that quotes those words changes nothing.
4. `sessionOf` answers the id a terminal was opened on or was matched to. `heldElsewhere` finds an `agy` that names the conversation in its command line and is not Apiary's.
5. `usage()` as in 6.2, one run at a time. An integer `remaining_fraction`, one limit, several limits, and an unreadable answer all work.
6. The plugin shows the tightest limit, a `short` text, every limit on hover, and a dashboard with Refresh. It has no refresh item of its own.
7. It polls every 5 minutes, backs off to 15 at most, keeps the last value as stale, and does nothing while the provider is off.
8. Claude's plugin sets `provider` and `short`. Its text, title and items are otherwise the same.

**Acceptance.** `antigravityScreen.test.ts`: "waiting is read from the permission screen", "a quoted prompt is not a prompt". `antigravityUsage.test.ts`: "the recorded answer". `antigravityUsagePlugin.test.ts`: "a failure keeps the last value as stale", "off means no process".

## C1: sessions, driving, schedules and switching (Wave 2b)

**Goal.** Everything that acts on a session asks its provider, and switching works. **Model.** Sonnet. **Read.** 4.4, 4.7, 7, 8.3. **Relies on.** `ProviderRegistry`, `HandoverWriter`, `ProviderSwitch`, `SwitchResult`, `ChatService.startIn`, `ConversationSync`, `SessionJournal.trim`.

1. Activity, following, tabs and restore use the session's provider. A tab's provider survives a restart.
2. `ActiveTabsService` calls `settle` after a new terminal's first turn and when it ends.
3. `SessionDriver` lists, starts, reads and messages every provider's sessions. A provider that is off is refused with its name.
4. A schedule for a `while-open` provider writes no OS job. It is sent while Apiary runs; a missed one becomes the usual notice. Auto-continue ignores providers without `limitReset`.
5. The note after an update leaves out scheduled jobs for non-Claude sessions. Removing a session trims its journal.
6. The draft of `handover.ts` is made with no process and no network in under 200 ms on a 50 MB transcript. It has the parts in 8.3 and no tool output. `recent` holds the latest messages of both sides, whole ones only, newest kept, within 40,000 characters.
7. `writer` is `null` with a reason when the old provider has none, is off, is signed out, or is known to be at its limit.
8. The note call never rejects: each failure is a `HandoverFailure`. A second request for one session cancels the first. Cancel ends the process.
9. The switch does, in order: check the recipient and that the new provider is ready; open the new chat; stop the old turn if `stopOld`; write the link; send the note. A failure to open stops and creates nothing.
10. It waits up to 10 s for the note to be taken or refused. A refusal comes back as `unsentNote` and `error`, with the session.
11. The old session's file, journal and row do not change, apart from a stopped turn. A working old session with `stopOld: false`, and a second switch while one runs, are refused.

**Acceptance.** `providerSwitch.test.ts`: "a new agent that is signed out stops and creates nothing", "a refused note comes back unsent", "a working session is refused unless it is stopped", "a second switch at once is refused". `handover.test.ts`: "never contains tool output", "the recent conversation keeps the newest whole messages", "no writer at a known limit". `handoverOnlyByPopup.test.ts`: "only the IPC handler calls the switch".

**Guards.** `sessionDriver.ts` is near its cap: move code to a new file rather than add.

## C2: residents' tools, helpers and privacy (Wave 2b)

**Goal.** Residents list, search, read, start and drive every provider's sessions, within one consent. **Model.** Sonnet. **Read.** 4.8, 5.3, 7, 8.4. **Relies on.** `helpersMayRead`, `UTILITY_PROVIDER`, `ASSISTANT_PROVIDER`, `OneShot`, `SessionDriver.startSession` with `opts.provider`.

1. `find_sessions`, `read_session`, `list_open_tabs` and the lines of `resumeLine.ts` name each session's provider. `find_sessions` takes an optional `provider`.
2. `start_session` takes an optional `provider`, checked by its schema, passed through `deskControls.ts` to the driver. Without it, 8.4 says which is used. `send_to_session`, `answer_prompt`, `interrupt_session` and `watch_session` work on every provider.
3. `scopeToAccount` also applies `helpersMayRead`, so a withheld session is unknown to every tool. Lists end with how many are withheld and where to allow it. `openTabs` drops withheld tabs by the tab's own provider, so no label shows.
4. Digests and the history scan skip withheld sessions before reading them. Withdrawing the consent forgets their digests.
5. Themes, pets, digests and the history scan get their runner from the utility provider's adapter; residents start on the assistant provider.
6. Regent's prompt and tool descriptions speak of the user's agent sessions. Offers and investigations keep starting Claude.
7. Export includes the journals and its README says so. Erase and the retention sweep trim journals; both skip a chat that is open and report it. Claude's files are left alone.
8. Slack desk, memory and not-received notes ask `helpersMayRead` for each event, through a new required member of `DeskParts` and `SentMessagesDeps`. A withheld event sends no note.
9. When reading stops being allowed (consent withdrawn, provider off), Regent's watches on those sessions end, and come back only when asked for again.
10. `proactiveContainer.ts` keeps withheld chat states from `sessionFeed`. The engine drops waiting signals about a withheld session before it writes a wake.
11. Pets' hourly lines and remarks use Claude sessions only, by `ActiveTabPayload.provider`.
12. `residentService.ts` is not touched.

**Acceptance.** `residentProviders.test.ts`: "without consent the session does not exist for a tool", "starts an Antigravity session when asked", "refuses to start one without consent", "a withheld tab's label is not listed", "a withheld chat's question makes no signal", "withdrawing stops a watch already running". `slackDesk.test.ts`, `memoryDesk.test.ts`, `sentMessages.test.ts`: "a withheld session's words and title stay out". `engine.test.ts`: "a signal waiting at withdrawal is dropped". `petLayer.test.tsx`: "an Antigravity title is not sent". `retentionSweeper.test.ts`: "an unused journal is trimmed and stays listed". `purgeErasure.test.ts`: "erasing journals keeps Claude's sessions". `helpersReadGated.test.ts`: "no helper reads a session without asking".

**Guards.** `privacyGated`: keep each start and its check in one function. `engine.ts` is near the size cap. `regentRealCalls`: old calls without `provider` still parse.

---

## J: the parts together (Wave 2c, alone)

**Goal.** Prove A, B1, B2, C1 and C2 on the real main code and `fake-agy`. **Model.** Sonnet. It writes tests only. A fault goes to the lead with a
failing test, who has it fixed on the owner's branch.

1. `antigravityChat.test.ts`: "streams, asks, is allowed, and finishes through ChatService"; "a crash mid-turn is filled in on the next open".
2. `switchProvider.test.ts`: "Claude to Antigravity and back makes three linked sessions".
3. `terminalToChat.test.ts`: "a new terminal gets its session, and its chat shows the text"; "opening the chat ends the terminal first".
4. `importConversations.test.ts`: "an imported conversation is found by search and by Regent".
5. `providerEnv.test.ts`: "no Claude value reaches the agy process".

---

## D: settings and status bar (Wave 3)

**Goal.** Settings → Providers, consent text, and several meters. **Model.** Sonnet.
**Read.** 4.6, 4.8, 8.5, 8.6. **Relies on.** `useProviders`, `ProviderBadge`, `StatusBarItem.provider`, `short`.

1. The section of 8.5. A provider that is not available has a disabled switch and its reason. Changes save at once.
2. Check runs `providersProbe` on the path just typed and shows the state it gives.
3. The Antigravity block says that what you type goes to Google, that Apiary asks for usage every few minutes, and how its terminals start.
4. Turning off the default provider sets the default to Claude and says so.
5. Accounts, sign-in token and auto-continue appear only for a provider with that capability.
6. The new consent and the erase item for journals show once Antigravity is on or has sessions.
7. With one meter the status bar is as today: same text, no badge. With two, each has its badge, in the order of 8.6, whatever tab is focused. The accounts filter hides Claude's items only.
8. At 620 px the `short` texts show and no meter is lost.

**Acceptance.** `severalMeters.test.tsx`: "one provider looks as before", "two meters keep their order when the focus moves", "a narrow bar uses the short text". `providersSettings.test.tsx`: "a program that is not found says so", "nothing is offered while a provider is not released".

## E1: chat box and chat pane (Wave 3)

**Goal.** The chat works for any provider and holds the agent chip. **Model.** Sonnet.
**Read.** 4.1, 4.2, 6.2, 7, 8.2, 8.3. **Relies on.** `useProviderInfo`, `requestProviderSwitch`, `ProviderBadge`, `ChatState.provider`, `ended`, `quietSince`.

1. Every control in section 7 is shown or hidden by capability. No component compares a provider id.
2. The agent chip stands before the model menu, names the agent, and lists the others. Those not ready are disabled with a reason. Picking one calls `requestProviderSwitch`. It is absent with one provider.
3. Model, mode and effort menus list what the chat's provider offers. For Antigravity that is Manual, Edit automatically, Auto and Plan, changeable at any time. Slash commands come from the provider.
4. All wording uses the provider's label. For a Claude chat, every existing text is the same.
5. `TurnEnding` shows why a turn stopped, for each reason but `done`. A denied turn never looks like an empty answer.
6. `QuietNotice` counts up from `quietSince` with Stop beside it, and goes when something arrives.
7. An agy question shows on the question card, with choices and a typed answer. "Always allow" is absent when it is not offered.
8. The handover message is folded to "Handover from Claude" and opens on click. A conversation that came from outside shows the one-place line of 6.2.
9. The schedule dialog says when a message is sent only while Apiary is open.

**Acceptance.** `agentChip.test.tsx`: "absent with one provider", "picking another agent asks for a switch". `antigravityChat.test.tsx`: "hides what Antigravity lacks", "a denied command says why the turn stopped", "a silent agent shows the seconds and can be stopped", "answers a question with own words". All with real input.

## E2: sidebar, tabs, new sessions and the switch popup (Wave 3)

**Goal.** Every session shows its agent, new ones can choose it, and switching is seamless. **Model.** Sonnet. **Read.** 4.7, 8.1, 8.2, 8.3. **Relies on.** `useSeveralProviders`, `useProviderSwitchRequest`, `ProviderBadge`, `SessionStart`, `SwitchResult`, the three handover channels.

1. The badge is on every tab, row and list of 8.2 when `useSeveralProviders()` is true, and nowhere otherwise.
2. On a tab it stands between the status mark and the title, never shrinks, and the accessible name starts with the agent.
3. "+", folder and worktree menus offer the providers as in 8.1. With one provider they are as today.
4. A start whose answer has a `sessionId` opens its tab at once, with no pending step.
5. The popup opens with the draft at once, and asks for the note only when `writer` is set. A note that arrives replaces untouched text only; after an edit, a link offers it.
6. The popup says who wrote the text, who receives it, and why there is no note when there is a reason.
7. Continue works while the note is being written. It is disabled only while the switch runs. A failure keeps the popup and the text.
8. The button reads "Stop Claude and continue" when the old session works.
9. The new chat takes the old tab's place, gets the focus, and gets the unsent text of the old chat box; an `unsentNote` goes there first, with its error above.
10. Headers link both ways between linked sessions.
11. Escape and Cancel close the popup, cancel the note, and change nothing.
12. "Add the recent conversation" appends `recent` below whatever is in the box, once, cut so the whole fits the limit. It is absent when `recent` is empty.

**Acceptance.** `providerTabs.test.tsx`: "agents differ with colour removed", "a long title is cut before the badge", "Claude alone shows none". `providerSwitchDialog.test.tsx`: "a late note does not replace an edit", "continues before the note arrives", "a failed note keeps the draft and says why", "the recent conversation can be added at a limit", "a failed switch keeps the text", "an unsent note is in the new chat box", "the new tab takes the old one's place". All with real input, checking what is visible.

## F: end-to-end tests, real `agy`, documents (Wave 3)

**Goal.** Prove the whole on the fakes, and make the real check repeatable. **Model.** Haiku.
**Read.** 10, and [antigravity.md](antigravity.md). F's specs are merged after E1, E2 and D.

1. The two specs of 10.3 pass three times in a row with `APIARY_PREVIEW_PROVIDERS=1`. The two merges keep every assertion, among them that the prompt is visible before any input. The budget stays at 177.
2. No spec can reach a real `agy`: one check fails if the fake was not the program started.
3. `tests/agy-compat/` runs only with `APIARY_LIVE_AGY=1`, uses a scratch folder and `--gemini-dir`, spends at most five short prompts, and records the version. F writes it and does not run it. The lead adds the script `test:agy-compat`.
4. `providers.md` explains the adapter, the journal, the one-live-surface rule, how to add a provider, and what to change when agy changes.

**Acceptance.** `providers.spec.ts`, both cases; `e2eBudget.test.ts` unedited.
