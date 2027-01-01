# Providers

Claude Code, Antigravity (`agy`), Codex and OpenCode sit behind one adapter, so the rest of main, the renderer
and the tests never branch on which agent a session runs. Claude is always on; the others are
off until the person switches them on in Settings. Codex and OpenCode are previews: each was written from its
documentation and source, and has not been tried with the real program.

## The descriptor

`src/shared/providers/` holds one file per provider with what both sides know before its program has said
anything (`ProviderDescriptor` in `types.ts`): its words, badge, search words, known models, minimum version,
the consent Claude's helpers need, its capabilities, how its terminal screen is read and how its chat looks at
work. `index.ts` closes them in `PROVIDERS`, keyed by `ProviderId`, and has the few words made from them
(`agentText`, `switchedTitle`, `updateCommand`). Nothing else keeps a table per provider: add a field instead,
with the code that reads it.

`status` is `released` or `preview`. A preview is written from documentation with no live check. It is off by
default and can be switched on like a released one, and its page in Settings says what it is. A provider can be
switched on when its adapter has a chat or a terminal, whatever its status, so an adapter gets its first part
only when all of them are complete.

## Models and efforts

A model id and an effort id are the provider's own words. The IPC guards (`isModelId`, `isEffortId` in
`src/shared/domain/chat.ts`) only keep out what could be read as a flag or is no id at all. Main then asks
`pickRefusal` (`src/shared/providers/accepts.ts`) before it starts or changes anything: a provider takes a model
that its program or its descriptor lists, or one that fits the descriptor's `modelId.pattern` and is not another
provider's. `modelId.strict` (Claude) holds even a listed id to the pattern, because it goes on a command line, and
`claudeModelArg` writes every `--model` given to `claude`. A saved default model is checked by the pattern alone,
so a pattern must fit every id the provider may ever list. Efforts are `{ id, label }`; a model may narrow them.

## The registry

`ProviderRegistry` (`src/main/providers/registry.ts`) is the only way the rest of main reaches a
provider. `src/main/app/providersContainer.ts` builds it with the adapters of `src/main/app/agents.ts` and the settings
reader. Its rules, each with a test in `tests/unit/providers/`:

- A provider that is off in settings does not start, whatever it was asked for.
- A provider that is not in `selectable` (those with a chat or a terminal) stays off whatever the
  settings file says.
- A session's provider is its stored row (`providerOf`); a tab's own provider wins over an unknown row.
- Each report from a running program (`readiness`, `version`, `capabilities`, `models`) is merged in
  and sent to the renderer through `changed`. `ProviderReport` is partial: a report never erases a
  field it does not mention.
- Readiness is measured, never assumed: `checking` until a look (`probe`, which starts no session)
  has answered, and `checking` may start. The switched-on providers are looked for once the first
  window has loaded and again when one is switched on or given another path
  (`src/main/app/providerProbes.ts`), and after a start that failed
  (`src/main/providers/startChecks.ts`). The sidebar of a window with nothing imported also looks for those that
  are off (`useLookForPrograms`), to say which agents are on this computer. Two who ask at once share one look.
  What was seen at one path is not said of a program at another.
  `not-found` is only for a program that the person's login shell does not find, or a path in Settings with no file that may be run: a
  start that ends with 126 or 127 asks the shell for it (`lookForProgram`), and its exit says `programMissing`
  (`src/main/exec/spawnLoginShell.ts`). The codes alone say nothing, since the stand-ins of asdf and nodenv end with
  them where no version is set for the folder. It is also the answer when no path is set and none is searched for. A look that fails any other way, a timeout too, reads `ready`
  with no version, and a spawn `error` is the shell or the folder, never the program.
- `capabilities(id)` is what the adapter declares, less what its running program said it cannot do
  (`narrowCapabilities.ts`): a report never adds an ability. It is the only answer the rest of main reads
  (`capabilities-via-registry`), and the windows get the same one in `ProviderInfo`.
  - `sessions.import` false: the program is not asked for its sessions, and the import dialog says so. Those
    Apiary already knows stay.
  - `sessions.changeSurface` false: a conversation open in its terminal or its chat is not taken to the other
    one. The Terminal button is off beside a running chat, and a message goes into the running terminal. One
    that is open nowhere starts in either.

Settings live in `src/shared/settings/providers.ts` (`providers`: one entry an agent,
each `enabled`, `binary`, `defaultModel`). A path that is set is used as given; a `null` path means
"find it on the login shell's `PATH`", unless `APIARY_NO_PATH_PROVIDERS` is set (the e2e harness sets
it), in which case a missing path is simply "not found".

What one agent has of its own over the choices for all agents is `providerOptions`
(`src/shared/settings/providerOptions.ts`). Its `defaultMode` is the permission mode a chat starts in when none is
picked for it (`startMode` in `chat/chatLaunch.ts`), while the agent has that mode; without one the agent starts in its
own, which the `own` of its `mode` field says on its page. A conversation whose agent remembers a mode goes on in that. Read a choice that has a shared value (`openAs`, `newInChat`,
`autoContinue`) with `effective(settings, provider, key)`, never from either place alone. Which agents a start
menu offers is `startMenuAgents` (`useStartMenuAgents()` in the renderer, `src/renderer/state/startMenus.ts`):
a hidden agent is still on, keeps its sessions and does its helper work, there is always one offered, and the
default is always one of them (`withShownDefault`, applied at every load and save).

## The adapter and its parts

An agent's own code implements `AgentProvider` (`src/main/providers/agent.ts`) and speaks its program's ids, any text,
called `nativeId`. The rest of main uses `ProviderAdapter` (`src/main/providers/types.ts`), which speaks Apiary's
`SessionId` only. `agentAdapter.ts` makes the one from the other and is the only place where the two names meet. It also
holds what no agent may skip:

- The two guards on an id. `NativeIds` (the store) holds every agent to what can be kept at all: not empty, at most 256
  characters, no control character, no leading `-` its program would read as an option. The agent's own pattern
  (`AgentProvider.nativeId`) then says what its program makes: a UUID for Claude, Antigravity and Codex. It is asked before
  an id is kept and again before it goes back to the program. An agent's code checks neither again; only Claude's command
  line does (`resumeCommand.ts`), since that is shell text. No error quotes an id, and text from a command line is looked up, never kept (`knownSession`).
- A session with restrictions (`LaunchPolicy`) is refused before the agent's code is asked, unless its `policy` is
  `enforced`. The policy is opaque to everyone but the module that enforces it: Claude's is read by `claudePolicy`, which
  throws rather than leave one out.
- `runningIn(table)` gives an agent's programs by session id: which are Apiary's own, and where the others run.

An agent that picks its own ids has one way to begin a chat, `create`, for a new conversation and a fork alike. It calls
`named(nativeId)` as soon as its program has said the id, which also writes down the account and the restrictions the
session keeps.

A new terminal gets its session in one of two ways. With `AgentLaunch.newId`, Apiary picks the id before the program
starts: the session is listed at once and its terminal is keyed by it, like a resumed one. Without it, the terminal has a
`new:` key, and its tab no Chat button, until `ConversationSync` finds the conversation by its folder and time: a few
seconds into the first turn (`terminalWorking`), or when a turn or the terminal ends. `AgentLaunch.takes` names what of a
permission mode, a model and an effort a terminal can be started with; any other is refused in words. No screen offers
them yet.

Both are one object with a fixed set of parts. A part that is `null` does not exist for that provider, and every caller
checks for it; a chat without `sendNow`, `stopTask` or `mcp` leaves the method out, and the person is told so by name:

| Part | What it does | Claude | Antigravity |
| --- | --- | --- | --- |
| `launch` (`ProviderLaunch`) | the terminal command for a new, resumed or forked session, and what session a terminal is on | `src/main/providers/claude/claudeLaunch.ts` | `src/main/providers/antigravity/launch.ts` |
| `chat` (`ProviderChat`) | a running conversation: `send`, `sendNow`, `interrupt`, `respond` to a card, `ChatSink` events | `src/main/chat/` | `src/main/providers/antigravity/chat.ts` → `src/main/providers/acp/acpEngine.ts` |
| `conversations` (`ProviderConversations`) | listing and loading the provider's own conversations | session files | `src/main/providers/acp/acpConversations.ts` |
| `usage` | the limits the provider reports | `null`: its own meter (`src/main/statusBar/claudeUsage/`) | `src/main/providers/antigravity/usage.ts` (`agy usage --json`) |
| `handover` (`HandoverWriter`) | writes the note a session carries to another agent | `claude -p` one-shot | `null`: unsupported |
| `journal` (`SessionJournal`), read back through `source` | Apiary's own copy of the conversation; its folder is watched and its text is removed through this part | `null`: its own files are read | `src/main/providers/journal/journal.ts`, written by `src/main/providers/journal/journalWriter.ts` |

`env` (`EnvRules`) names the variables of other programs that the agent's own may not see. Every start says whose rules
hold (`envRules` of `spawnLoginShell`, `loginShellInvocation` and `PtyManager.spawn`), or `null` for a program
that is no agent's, and they are applied after the login shell has read the person's profile.

**What runs** is asked of `RunningSessions` (`src/main/providers/runningSessions.ts`) and nothing else. Each `look()` reads the
processes once, hands that reading to every agent's `scan`, and adds the sessions in Apiary's own chats and terminals. The
running marks in the session list, the refusal before a chat or a terminal starts, and the guard before Remove, Erase and a
move all read that answer.

- An agent that could not be told about (`knows` is false) is never read as "none running": a start goes on and the log says
  so; a removal or a move asks the person (Remove anyway, Move anyway), saying why Apiary cannot tell; erasing and the
  retention sweep, where nobody is asked, refuse and name the cause; a running mark stays as it was. The cause is
  `whyUnknown`: this computer has no `ps`, where trying again never helps, or this look failed. A session that is known to
  run is refused whatever the person says. An agent whose processes never say (`processes: null`) is not asked about.
- What a person runs in one of Apiary's shell tabs is theirs, not Apiary's (`ProcessTable.isOwn`), so it refuses a start too.
- A program that does not say which conversation it has open (`nativeId: null`, a plain `agy`) counts for none: otherwise no
  session of that agent could be removed while one is open. The Remove dialog says that it runs (`mayBeOpenElsewhere`).
- Any program with an agent's name can make a conversation look open. It can only refuse, and "Open anyway" is the way out
  for every agent, in a terminal and in a chat.

`src/main/providers/program/` holds what running any agent's program needs, whatever it speaks: `agentProgram.ts` its process
and the lines it says, `programRuns.ts` a short run such as `--version` and a program that is not there, `patience.ts` one that
takes too long. An agent's own folder never keeps a second copy of these.

Antigravity speaks ACP (Agent Client Protocol) over stdio. `src/main/providers/acp/` is one engine for every agent that
does. It names no agent, and nothing outside `src/main/providers/` imports it (two lint rules, `acp-names-no-agent`
and `acp-stays-in-providers`):

- `dialect.ts` (`AcpDialect`): everything the engine is told about one agent: its command and environment rules, mode and
  effort ids, how it says things (`AcpReader`), how its questions become cards (`AcpAsk`), its failures, texts and time limits.
  It also says whether the agent takes a second prompt during a turn (`midTurn`) and a permission mode while it runs
  (`modeChange`). For one that does not, the engine holds messages back, and starts the program again between turns
  and goes on with the agent's own resume, without a replay. A card can be `background` work's: it outlives the turn.
- `acpEngine.ts` is one conversation (the turn, the queue), `acpLoad.ts` how one the agent has is opened, `acpCards.ts` its open questions,
  `acpSettings.ts` the model, effort and mode it is told.
- `acpConversations.ts` starts and greets the program, and lists and loads its conversations. `acpChat.ts` is the `chat` part.
  A permission card shows the agent's own choices when Apiary's three buttons could not tell them apart (two of a kind, or an unknown kind).
- `acpProcess.ts` (`startAcp`): the one place an ACP agent is started, through the login shell with the environment rules of
  its dialect, in a process scope of its own.
- `acpClient.ts` (`AcpClient`): JSON-RPC both ways over lines. A request has a timeout unless it passes `timeoutMs: null`
  (a prompt lasts as long as its work). `acpGuards.ts` and `acpTypes.ts`: what a message must look like before anything reads it.
- `acpEvents.ts` (`AcpUpdates`) and `acpForms.ts` are readers a dialect can use, or leave for its own.

Antigravity's dialect is `src/main/providers/antigravity/dialect.ts`. Beside it `tools.ts` names agy's tool calls as the timeline
does, `acpFailure.ts` finds the failures agy sends as text before it ends a turn normally (`turnFailure`, `errorEnd`; only
wording agy uses, on a line of its own, so a quoted error is not one), and `runAgy.ts` runs the short commands such as
`agy usage --json`.

An `agy` older than the descriptor's `minimumVersion` is `too-old` (`probe.ts`): with two running it could mix up conversations or
sign the person out. The probe, the start of every chat, and the listing and loading of conversations check it.

### The rules an OpenCode start carries

OpenCode takes its permission rules from its configuration alone, and the last rule that fits wins. So a start hands it
`OPENCODE_CONFIG_CONTENT`, the layer above the person's own files, and that layer says their rules again after the mode's:

- `configVariables.ts` asks the login shell where the person's files are, and `configFiles.ts` (`readPersonsConfig`) reads them in
  OpenCode's own order. `configText.ts` and `configRules.ts` keep only permission rules and agents' names, of both versions of its format.
- `rules.ts` (`openCodeConfig`) builds the value for a mode, or says why it will not. A file that cannot be read or understood
  refuses the start and is named: **a start may never be freer than the mode Apiary shows**.
- `command.ts` (`openCodeLaunch`) checks that the value arrived whole before the program runs. The value never goes to the log.

Not seen: settings of an organisation, a macOS profile, and what a plugin changes. The agent's page in Settings says so.

## Sessions and journals

`src/main/providers/journal/journal.ts` writes Apiary's record of a non-Claude conversation:
`<root>/<folder slug>/<session id>.jsonl` under `journals/<provider>/`, in a strict subset of Claude's
entry shapes, so the scanner, the reader and the search index read it as they are. Its first line and
the line ending each write are `ai-title` entries carrying the title and the time of the last message;
the scanner reads them from the ends of the file only. Files are mode 0600, folders 0700. The row is in
[`docs/environment.md`](../environment.md) and the journal is in the purge and export targets
([`src/main/privacy/CLAUDE.md`](../../src/main/privacy/CLAUDE.md)).

`conversationSync.ts` joins a provider's own conversations to those journals and to Apiary's rows. It
loads a conversation into its journal only when it lacks some of it and no chat holds it.
`src/main/providers/journal/lost.ts` is the comparison behind a load: what the journal holds that the program's own replay
no longer does (a plan row, for one, is live-only and no replay repeats it), so the load keeps it.

## One live surface per conversation

A conversation has one live surface at a time: a chat, or a terminal, or nothing. The program does
not lock it, and two live surfaces on one conversation lose a turn. `conversationSync.ts` answers
"is this held?" from the chat and terminal surfaces it is given (`surfaces.chat(id)`,
`surfaces.terminal(id)`, and a matched pty that is still alive).

A load only reads, so it is allowed beside a terminal: agy's terminal keeps its turns and its memory.
The chat view of a session in its terminal is loaded when it is opened and after each turn while it is
on screen (`terminalTurnOver`); the journal stays marked as behind until the terminal ends.
Starting a chat on a session a terminal holds takes the terminal over (`takeOver`) as Claude's chats do.
Tests: `tests/unit/providers/` and `tests/integration/providerWiring.test.ts`.

## Switching a conversation, and the note

Moving a chat to another provider is `src/main/sessions/providerSwitch.ts`. It picks the writer for
the session it is leaving (`writerFor`): the agent that is left writes the note when it can, and
Apiary's own draft (`src/main/sessions/handover.ts`, `draftHandover`, made at once from the transcript,
no model) is used when it cannot. The reasons a writer is missing are fixed (`HandoverFailure`):
`unsupported` (no `handover` part), `off`, `signed-out`, `limit` and `cancelled`. The renderer shows the
draft in `src/renderer/features/dialogs/ProviderSwitchDialog.tsx`, where it can be edited; Continue
starts a linked chat in the same place with the edited text as the first message. The folded note in
the transcript is `handover-message`; the chat's live recap is a different thing.

Either way the note carries the conversation itself: everything both sides said, without tool calls or
their output. Past `HANDOVER_MAX_CHARS` it is shortened with no model: the first request, one line per
later request, and the newest messages whole (`HandoverDraft.carried` says which, and the popup shows
it). A conversation switched twice carries the first agent's words too, inside the second's note.

The new chat is titled after the old one, "AG to CC switch: <old title>" (`switchedTitle`), once it has
a row. Claude writes no file until it has started and taken the note, so the renderer waits for the row
too (`src/renderer/state/sessionArrival.ts`) before the tab moves.

Continue closes the popup at once (`src/renderer/app/useProviderSwitching.ts`). A notice at the bottom
right with the new agent's working glyph (`src/renderer/app/useStartNotice.ts`, used for every start)
stays until the chat opens. A switch that fails says why there, and its button reopens the popup with
the text. If the person has gone to another tab meanwhile, that tab stays in front.

The note is what the new agent receives, so it is the text the person confirmed, not the writer's
original. The e2e spec `tests/e2e/providers.spec.ts` checks this against what the fake agy received.

## One-shot calls and the chat's own cards

Permission and question cards are the chat's `respond` path, not a provider part: a card's answer
goes back to the program as one ACP reply (`optionIdFor`: allow once, allow always when the program
offers it, or reject once). An answer the program did not offer is never invented.

An agent may send its own choices (`ChatPermissionRequest.options`, each with a `kind`) and what they cover (`terms`: how
long "always" lasts, what a refusal ends). Then its labels are the buttons. `src/shared/permissionOptions.ts` cleans and
cuts the text, and `answerTo` checks every answer in main, whoever gives it: only an option the card has, and for a plain
yes or no (Regent, Slack) the one option of that kind. A `kind` Apiary does not know is `unknown`: shown, said to be
unknown, and picked by nothing but a click on it. Two that allow in the same way are never told apart by a plain yes. A
refusal always goes through. A card's `requestId` is never used twice.

Left to itself agy acts without asking, so `acpSettings.ts` sends the chat's mode before any message and
stops the chat if agy refuses it. In Manual agy still writes files under the system's temporary folder
without asking; elsewhere it asks, and it asks for every command.

A mode chosen during a turn holds from the next one: agy 1.6.4 says at once that it is in it, and ends the turn in the
old one (`modeChange: 'next-turn'`), whichever way the change goes, unless it had not begun its first step. The chat says so. For Auto, `AcpCards.allowReads`
says yes to the rest of the turn's `read_file` requests, which agy in Auto never asks about; Apiary cannot judge a
command or an edit, so those are still asked.

## Privacy

- Claude's limits are asked of the installed Claude Code (`claude -p "/usage"`,
  [ADR-0030](../adr/0030-claude-usage-is-asked-of-claude-code.md)); Apiary never reads its token.
  `agy usage --json` is a program the person installed, asked for by Apiary's usage read
  (`src/main/providers/antigravity/index.ts`); Apiary never reads a token for it.
- Journals hold conversation text. They are in the purge and export targets, and the diagnostic log
  never gets conversation content ([`src/main/log/CLAUDE.md`](../../src/main/log/CLAUDE.md)).
- The stderr of `agy acp` is drained and dropped in `src/main/providers/program/agentProgram.ts`, since it can hold conversation text.
- Apiary never reads a provider's credential store; a signed-out program reports `signed-out` and the
  person signs in with the program itself.

## Codex

A chat is one `codex app-server` of Apiary's own, over its pipes (`src/main/providers/codex/`). It never uses
Codex's daemon, a socket, or what Codex calls experimental.

- `client.ts` and `rpc.ts` carry the messages, `threads.ts` has the calls, `events.ts` and `items.ts` read what comes
  back, `cards.ts` holds what the person is asked, and `turns.ts` runs one turn at a time. `engine.ts` joins them.
- Codex takes a mode, a model and an effort only with a message, so `choices.ts` holds them until the next one, and
  one made during a turn is shown when that is over.
- The mode it says it took is checked on every start and resume (`opening.ts`). More freedom than was asked for,
  or a mode Apiary has no name for, ends the start with the reason.
- Manual rests on a policy Codex is retiring. Once it is refused, Manual is offered no more: a new chat nobody
  chose a mode for goes on in "Edit automatically" and says so, and one that was in Manual is not opened.
- Codex takes no words with a "no", so they follow it as text for the running turn, or as the next message.
- It gives items other ids when a conversation is read back. The journal pairs tool calls without them
  (`src/main/providers/journal/sameCalls.ts`), for every agent.
- `codex login status` prints part of an API key: its text is read in `probe.ts` and never logged or shown.
- In a terminal it is `codex`, or `codex resume <id>`, with the mode, model and effort as flags (`launch.ts`), and what
  it is doing is read off its screen (`src/shared/codexScreen.ts`). Manual there is a read-only sandbox, so each change asks.
  No screen of it was recorded, so a message is typed only while its message box is seen (`takesMessage`): a question
  Apiary does not know would take the Enter for an answer.
- It writes a conversation to disk with its first message. One that has none is not opened in a terminal, which would
  not find it. A new terminal's conversation is found in the list, whose times are whole seconds (`threads.ts`).
- Its usage limits are asked for through its own sign-in (`usage.ts`). A chat stopped by one says when it lifts, and
  auto continue goes by that: Codex has no session file for Apiary to read it from.
- A run for one answer (`CodexRuns`) starts in the home folder. None runs a prompt: every way Codex does lets it use tools.

## OpenCode

A chat is one `opencode acp`, run by the shared ACP engine (`src/main/providers/acp/`); what is OpenCode's own is in
`src/main/providers/opencode/dialect.ts` and the files it names. The rules each start carries are described above.

- A mode is in the rules a process starts with, so another mode restarts the process and resumes the conversation.
- Each model has its own sign-in. Error -32000 on a prompt costs that turn only (`AcpDialect.signIn`), and says what to do.
- With nobody signed in, OpenCode answers with models it hosts. A new chat that has no others says so (`options.ts`).
- A terminal has no handshake, so its version is asked first (`requireKnownVersion`): an older OpenCode would read the rules
  as none. It starts in Manual, whatever mode chats start in, on an id Apiary picked. The session is made by
  the first message; opened in a chat before that, it goes on as a new conversation.
- A chat's process does not say which conversation it is on, so an OpenCode Apiary did not start counts as unnamed: Remove mentions it.
- The limits are those of OpenCode's Console, an experimental call. No other provider's can be read.
  With nobody signed in there, there are none, and the status bar has no meter (`src/main/statusBar/usageMeter/plugin.ts`).
- A message is typed into a terminal only while the message box is at the foot of the screen (`takesMessage` in
  `src/shared/opencodeScreen.ts`). A theme with no background draws no edge to know it by, so nothing is typed there.

## Testing with the fakes

- `tests/fixtures/fake-agy.mjs` replays recorded ACP transcripts from `tests/fixtures/agy/acp-<sample>.jsonl`,
  chosen by `FAKE_AGY_SAMPLE`. It matches each message the app sends to the next recorded message by
  method name, not by text. `APIARY_FAKE_AGY_LOG` makes it append every line it is sent, so a test can
  check what the program received.
- `tests/fixtures/fakeProviders.ts` (`FAKE_PROVIDER_SETTINGS`): Antigravity points at `fake-agy.mjs`,
  Codex at `fake-codex.mjs`, OpenCode at `fake-opencode.mjs`, and Claude has no binary of its own (the launch's `claudeBin` option writes
  `providers.claude.binary`). Every e2e launch writes these paths, and the harness fails the test if a program that starts is
  not one of them (`tests/e2e/providerPrograms.ts`).
- `tests/e2e/providers.spec.ts` drives the real app against the fake: a Claude terminal beside an
  Antigravity chat, and a switch with an edited note.
- `tests/providers/codex/` is a stand-in for `codex` made from its documentation: `shapes.mjs` is what it says, `rules.mjs`
  what it refuses. Replace a shape by a recorded one when somebody with Codex makes a recording.
- `tests/providers/opencode/` is one for `opencode`, made in the same way. It complains when a start's rules would not ask.
- `tests/agy-compat/` runs Apiary's readers against the installed `agy`. It is opt-in (below).

## One suite for every agent

`tests/conformance/` runs the same cases for each agent, over the real container and a stand-in program
([ADR-0031](../adr/0031-an-agent-nobody-ran-ships-as-a-preview.md)). `npm test -- tests/conformance` runs all of them.

- A **kit** (`tests/providers/<agent>/kit.ts`) is all an agent supplies: a stand-in that acts neutral steps ("say", "ask
  for permission", "crash") in the program's own format, and a statement written by hand of what the agent can do.
  The suite compares that statement with the descriptor.
- A **case** (`cases/`) never names an agent. `needs` picks its half: what must happen where the agent can,
  and what the person is told where it cannot. A half nobody has written fails by name.
- Each case about two agents runs with every agent beside another (`ring.ts`), so one agent's change that
  spoils another's session is found.
- A stand-in keeps what it refused, and `inWorld()` fails the case when there is anything, or when a program is
  left running. So a wrong message fails even when the screen looks right.
- `echo` is an agent only the tests have. It keeps the suite, and the code under it, free of the real agents' habits.
- `gaps.json` can let a preview off a case, with the reason, and an entry must go once its case passes. It is empty.

## What a release needs of an agent

`npm run release` reads `PROVIDER_CHECKS` in `scripts/provider-compat.mjs`. An agent whose `status` is `released`
needs a row there with a live check that passed on a recorded version, and where its program is installed, on that
version. A preview needs none.

To make a preview released: somebody with the program works through the live check, its answers replace the
documented shapes in the stand-in, a `tests/<program>-compat/` records the version, and `status` and the row change together.

## Live check: `tests/agy-compat`

`npm run test:agy-compat` sets `APIARY_LIVE_AGY=1` and runs `config/vitest/agy-compat.config.ts`. Without the
variable every test is skipped and no process starts. With it, the run works in a scratch folder with agy's
data in another (`--gemini-dir`), sends two short prompts and one that cannot leave the machine, and checks the handshake, a streamed turn, a permission card answered, a
conversation loaded again, and `agy usage --json`. It also reads two things that cost nothing: the trust question
of a new folder, which it never answers, and a turn with the network refused to that one process, which agy
reports as a `⚠` line and then ends normally. It uses `startAcpClient` and Antigravity's
dialect, not a copy. On success it writes the version agy reported to
`tests/agy-compat/verified.json`. The lead runs it; nothing in CI does.

## When agy changes

1. Run `npm run test:agy-compat` and read the first failure. A change in an ACP method or field shows
   there, with the message it came from.
2. The field's reader is in `acpGuards.ts` (what a message must look like) or `acpEvents.ts` (what it
   means). Change the reader, not the caller; add the new shape to a recorded transcript
   (`tests/fixtures/agy/`) so the fake replays it.
3. A new permission option kind goes in `optionIdFor`, with a test that it never picks a wider one.
4. A change to `agy usage --json` goes in `src/main/providers/antigravity/usage.ts` (`bucketWindow`, `windowsOf`).
5. A new session update kind that Apiary does not map is kept in `AcpUpdates`' `unknown` set and not
   turned into a row; map it, or leave it out on purpose and say so in `acpEvents.ts`.
6. Update `verified.json` only by running the live check on the new version.

## How to add a provider

1. Add its id to `PROVIDER_IDS` (`src/shared/domain/ids.ts`) and its descriptor to `src/shared/providers/`,
   with a line in `index.ts`. Its settings defaults and search words follow from it, and `fields` are the rows of its page in Settings
   and their search entries, each drawn only while the agent can do it (`shownFields`). One written from
   documentation has the status `preview`.
2. Write its code under `src/main/providers/<name>/` as an object that matches `AgentProvider`
   (`agent.ts`), in its program's ids. A part it does not have is `null`; do not stub it with a function that does nothing.
3. Add it to `builtInAgents` in `src/main/app/agents.ts`, built from the `ProviderContext` made there (its journal, the
   source over it, its settings). Nothing else in main imports the adapter; everything goes through the registry.
   A test puts an adapter with no code in `src/` into the real graph with `testAdapters`
   (`tests/fixtures/testAdapters.ts`), which needs the preview flag. `tests/fixtures/echoProvider.ts` adds a fourth
   agent, `echo`, to the ids and descriptors of the test file that imports it.
4. If it speaks ACP, start it with `startAcp` and talk to it with `AcpClient`; if not, use
   `createExec` for short commands and `spawnLoginShell` for a long-lived one. Never `node:child_process`
   outside `src/main/exec/` (`no-raw-subprocess`).
5. Add a fake under `tests/fixtures/` and a row in `FAKE_PROVIDER_SETTINGS`, so the e2e launch check
   sees its program as a fake.
6. Write its kit in `tests/providers/<name>/`, add it to `KITS` (`tests/conformance/kits.ts`) and run it from
   `tests/conformance/<name>.test.ts`. What only this agent does is tested in `tests/unit/providers/`, wiring in
   `tests/integration/providerWiring.test.ts`, and one e2e spec only for the real wiring. Name the provider here.

Rules that apply and where they are enforced: `ipc-through-registrar` and `construct-in-container`
(root `CLAUDE.md`), `platform-via-ui` in the renderer, and the architecture tests named in the root
map's Providers row.
