# src/main/chat: chat mode in the main process

Read with root CLAUDE.md. The whole path from the message box to the screen is in
[`docs/architecture/chat.md`](../../../docs/architecture/chat.md); this is what to know before
editing the files here. Protocol rules (one process per session, the JSONL stays the record, a
message sent mid-turn, subagent messages) are in [`src/main/CLAUDE.md`](../CLAUDE.md).

## What lives here

- `chatService.ts`: `ChatService`. Decides whether and how a chat starts (take-over, folder check,
  permission default), the actions, `terminalBusy`, `reload` (start the session's claude again for
  new MCP servers) and `/clear` adoption.
- `chatDelivery.ts`: `ChatDelivery`, per-window delivery, the lifecycle announcements and pruning of exited chats.
- `chatManager.ts`: `ChatManager`. The chats by session id, each a `ChatEngine` its provider opened
  ([`src/main/providers/`](../providers/CLAUDE.md)). Holds processes; decides nothing.
- `chatLaunch.ts`: what a chat of a given provider is started with (model, account, mode, playbooks).
- `chatRestart.ts`: `restartChatOn`, a running chat started again on the same conversation.
- `liveSessions.ts`: which terminals and accounts are in use.
- `claudeChat.ts`, `claudeHandover.ts`: Claude's `ProviderChat` and its note for another agent.
- `chatSession.ts`: `ChatSession`, Claude's `ChatEngine`. One chat: what claude prints to `ChatState`, actions to lines for it.
- `claudeProcess.ts`: `ClaudeProcess`, the one owner of a long-lived stream-json `claude`, under chats and
  residents (`ResidentChat`) alike: spawn, lines (`lineBuffer.ts`), stderr, control requests and their
  answers, interrupt, limits, stop, one `onExit`. It decides nothing, and has no mode for either owner:
  what a line or an exit means, and permission prompts (a chat drops its open ones at a `result`, a
  resident does not), stay with the owner.
- `protocol.ts`: the stream-json protocol, pure. Read its header before changing anything.
- `rateLimits.ts`: `rateLimitsOf`, the account's limits from the `rate_limit_event` claude prints each turn;
  `ClaudeProcess` reads them, and `ChatManager` and `ResidentChat` hand them on (`onLimits`) to the Claude usage item's `UsageFeed.reported`.
- `mcpProtocol.ts`: the MCP control requests behind the `/mcp` card (`ChatSession.mcp`), pure.
- `openElsewhere.ts`: `SessionOpenElsewhereError`, thrown when a claude Apiary did not start has the session.
- `aside.ts`: a `/btw` question, answered by a one-shot claude apart from the session.
- `startMode.ts`: `chatStartMode`, the permission mode a chat starts in.

## The sanctioned way

- **A new chat action** (a control request, a setting): add the line builder to `protocol.ts` and a
  method to `ChatSession`, `ChatManager` and `ChatService`; add the `chat*` channel and its handler
  with `npm run new -- ipc <name>`; add a command in `src/renderer/state/chatStore.ts`.
- **A new thing to read from claude's output**: extend `reduce` in `protocol.ts` and the fields of
  `ChatState` in `shared/domain/chat.ts`. Measure the real output first and put the claude version in
  the comment, as the existing cases do. Unknown lines must leave the state as it was.
- **A session's launch policy (investigations) applies on every start, fresh or resumed.**
  `ChatService` asks `deps.launchPolicy(sessionId)` in `start`, `startNew` and `restartChat`, and
  `TerminalService` asks it in `respawn`, `resume` and fork (so a terminal-mode `reload` is covered).
  The policy (`LaunchPolicy`, `pty/resumeCommand.ts`) gives `--disallowedTools`, `--settings` (the
  shell guard hook), `env` merged after the account's, and a permission mode that never skips prompts
  (`restrictedMode`). A new start path asks the policy too.
- **`[From Regent]` is added in one place, `SessionDriver`**, and a person's text has a leading one
  neutralised (`neutraliseFromRegent`) in the `chatSend`, `sendPrompt` and `ptyWrite` handlers.
- **Starting the process**: only `new ClaudeProcess` (the `one-claude-process` rule in `.dependency-cruiser.cjs`).
- **Who hears a state**: `ChatService.onChanged`, through `ChatDelivery`, sends `chatChanged` to attached windows and
  announces `chatLifecycle` to all. Do not call `broadcast` for chat state.
- **Construction**: `ChatManager` and `ChatService` are built in `createContainer` only.

## Tests

- `tests/unit/chatProtocol.test.ts`: the reducer, from recorded lines.
- `tests/unit/chatService.test.ts`: take-over, adoption, per-window delivery, pruning.
- `tests/unit/claudeProcess.test.ts`, `tests/unit/chatSessionProcess.test.ts` (and the resident's
  `tests/unit/residents/residentChatProcess.test.ts`): the process on a claude the test scripts byte by
  byte (`tests/fixtures/scriptedClaude.ts`).
- `tests/unit/chatSpawnError.test.ts`: a spawn that fails ends the chat as `exited`.
- `tests/integration/chatManager.test.ts`, `tests/integration/chatStartMode.test.ts`: a real process
  (`tests/fixtures/fake-claude-chat.mjs`) and the settings files.
- `tests/e2e/transcriptChat.spec.ts`: the real app, including `/clear`.

## Pitfalls

- **Non-JSON lines are normal.** A login shell can print before `exec`; `parseLine` returns null.
- **Our own `stop()` is never an error.** claude exits 143 on SIGTERM instead of dying of the
  signal, so `ClaudeExit.stopped` says `stop` asked for it and `ChatSession` treats that exit as clean.
- **`exited` is final.** `ChatSession.update` ignores everything after it: a reply to a request that
  was in flight (`initialize`) settles after the exit and used to emit the exited state again, so
  `chatLifecycle {running:false}` went out twice. A new run is a new `ChatSession`.
- **A failed start must still end the chat.** `ClaudeProcess.exited` settles on spawn errors too; without
  that, `stopAll` hangs and the app cannot quit. A stdin write after exit is swallowed by a listener.
- **Two `claude`s on one session corrupt the file.** Stop the terminal before a chat starts and the
  chat before a terminal resumes. `start` and `resumeInTerminal` refuse a session a claude outside
  Apiary has open (`deps.elsewhere`, from `claude/live/liveSessionDetector.ts`), before anything of
  Apiary's own is stopped. Only a person's "Open anyway" passes it (`anyway`), and then only that
  person's own sends (`person`) keep passing. A failed look refuses nothing. A new start path on an
  existing session goes through one of these two.
- **`exited` can come before the process has gone** (agy, up to 3 s when it ignores SIGTERM; claude never).
  `ChatManager.ended` waits for it, and a start on an existing session asks that last. Nothing starts after
  `stopAll`, which also aborts a `create` under way (`tests/integration/providers/agyProcesses.test.ts`).
- **A `/clear` changes the session id mid-chat.** The manager re-files the chat; both keys receive
  the state until the tab follows. Mint the new id once, after the UUID check, with `asSessionId`.
- **A turn can start with nothing sent** (a background task finished), so busy starts at the first
  streamed message, not at `send`.
- **Only the newest 200 streamed messages are kept** (`MAX_LIVE`); the transcript has read the rest.
- **A `result` ends the turn even with a queued message pending.** A message claude never takes in
  stays `queued`, and must not keep the chat busy, or the working line stays on after the turn.
- **Stop must end a busy chat even when claude ends nothing.** `send` marks the chat busy at once,
  and only a `result` clears it; an interrupt with no turn running gets a `control_response` and no
  `result` (measured on 2.1.302). `ChatSession.interrupt` ends the same turn itself
  `INTERRUPT_SETTLE_MS` after the answer, through `consume`, as a `result` would
  (`tests/integration/chatManager.test.ts`, the fixture's `/silent`).
- **An interrupt keeps a queued message claude had not taken in.** It stays `queued`, and Send now
  sends it as a turn of its own (`tests/integration/chatManager.test.ts`).
- **A window's attachments follow the page it shows.** A link clicked in a reply starts a navigation
  that the guard cancels, so `windowLifetimeWatcher` listens to `did-navigate`, not
  `did-start-navigation`, or the chat stops reaching the window
  ([windows and tabs](../../../docs/architecture/windows-and-tabs.md)).
- **An exited chat nobody shows is forgotten**, so its error text is gone when a tab opens later.
- **The default mode is `auto`** unless Claude Code's own settings pick one
  ([ADR-0017](../../../docs/adr/0017-chat-defaults-to-auto-permission-mode.md)).

## What makes a chat busy

A `result` ends the turn, except one `isNoticeResult` knows: on a resume, claude first clears the notice of a
background command the last run left unfinished and prints a `result` for it before it reads what was sent.
`ChatSession` and `ResidentChat` both skip it, or the message just sent reads as answered with nothing.

`reduce` marks a chat busy from claude's lines, so a line that only looks like a turn leaves the working
animation running with no `result` to end it. `set_model` does this: claude replays "Set model to …" (`isReplay`,
wrapped in `<local-command-stdout>`) with no turn behind it. `tests/claude-compat/idleChat.compat.test.ts` changes
everything the window can change in an idle chat on the installed claude and expects it to stay idle: add a new
control there, and make `tests/fixtures/fake-claude-chat.mjs` print what claude printed.
