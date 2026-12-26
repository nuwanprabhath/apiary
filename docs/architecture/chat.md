# Chat mode

Read with root `CLAUDE.md`. This is the path of one chat from the message box to the screen and
back, across main and renderer. Folder detail: [`src/main/chat/CLAUDE.md`](../../src/main/chat/CLAUDE.md)
and [`src/renderer/features/chat/CLAUDE.md`](../../src/renderer/features/chat/CLAUDE.md).

With "Run sessions as a chat" on, the transcript's message box drives the session as a chat instead
of typing into a terminal. Main runs `claude` with `--input-format stream-json`,
`--output-format stream-json` and `--permission-prompt-tool stdio`, through the login shell, and
turns its output into one `ChatState` per session (`shared/domain/chat.ts`).

## The pieces

| Piece | Where | Job |
| --- | --- | --- |
| `ChatService` | `src/main/chat/chatService.ts` | Decides whether and how a chat starts: take-over, working-directory check, permission default, `/clear` adoption, who hears about it |
| `ChatManager` | `src/main/chat/chatManager.ts` | Holds the `ChatSession` of every session by id; `forget` drops an exited one |
| `ChatSession` | `src/main/chat/chatSession.ts` | One chat: what claude prints to `ChatState`, actions to lines for it |
| `ClaudeProcess` | `src/main/chat/claudeProcess.ts` | One long-lived `claude`, for a chat or a resident: spawn, lines, control requests, interrupt, stop |
| Protocol | `src/main/chat/protocol.ts` | Pure: parses lines, reduces them into `ChatState`, builds replies |
| `spawnLoginShell` | `src/main/exec/spawnLoginShell.ts` | Starts `claude`; its `exited` promise always settles, even when the spawn fails |
| `WindowAttachments` | `src/main/windows/windowAttachments.ts` | Which window shows which session (shared with ptys) |
| Handlers | `src/main/ipc/handlers/chat.ts` | Adapter from the contract's `chat*` channels to `ChatService` |
| `chatStore` | `src/renderer/state/chatStore.ts` | Keyed store (`createKeyedIpcStore`) plus the chat commands |
| `useChatTakeover` | `src/renderer/features/workspace/useChatTakeover.ts` | Keeps tabs in step with chats started or moved anywhere |

## One message, end to end

1. The composer (`features/transcript/Composer.tsx`) calls `startChat` then `sendChat` from
   `chatStore`. Both are awaited, so a failure keeps the text in the box.
2. The handler calls `ChatService.start`. If a chat is already running it is returned. If the
   session runs in a terminal, `takeOver` must be true; then `PtyManager.killAndWait` stops that
   terminal first. The folder must still exist. The permission mode is the composer's pick, or
   the one chosen for the agent in Settings, or for Claude `chatStartMode` (`auto` unless Claude Code's own settings
   choose one). A session with a launch policy runs in Manual or Plan only (`chatManager.ts`).
3. `ChatManager.start` builds the command (`buildChatCommand`) and starts it (`ClaudeProcess`, over `spawnLoginShell`).
4. `ChatSession` writes the user line to stdin and reads stdout. Streamed text is emitted at most
   every 120 ms. Every state goes to `ChatService.onChanged`.
5. `onChanged` sends `chatChanged` (a `ChatPush`: the whole state the first time, then only the
   fields that changed, with the `seq` they apply onto) only to windows attached to that session, and announces
   `chatLifecycle` to every window when the chat started, moved or ended.
6. The renderer's `chatStore` applies the push to that session's key. Only that session's readers
   re-render.

The session's JSONL stays the record. Streamed messages carry the uuids the file gets; `ChatState.live`
only covers the gap until the transcript has read them (`mergeLive` in `shared/chatTimeline.ts`).

## Delivery is per window

A chat streams about 8 pushes a second (one per 120 ms, each carrying only the fields that changed). Sending that to every window woke every pane.

- A renderer sends `chatAttach(sessionId)` when a session's key gets its first reader in
  `chatStore`, and `chatDetach` when the last reader leaves. Attach is sent before the state is read,
  and IPC from one renderer is ordered, so no update falls between the two.
- `ChatService.attach` and `detach` record it in `WindowAttachments`. A closed or reloaded window is
  dropped by `windowLifetimeWatcher`; a reloaded renderer re-attaches as its panes mount.
- `chatChanged` goes to the windows attached to the session, and to those still attached to the
  session a `/clear` left (`previousSessionId`).
- A window's first push after it attaches is the whole state (`ChatService.owedWhole`), whatever the
  others get, so a view that opens mid-stream starts from a state it holds.
- A view whose copy cannot take a delta (it missed one) attaches again and fetches once, dropping
  deltas until the whole state arrives (`chatStore`'s `behind`). Fetching for every delta never
  caught up: each fetch was superseded by the next while the stream (a push every ~120 ms) outran
  the round trip, which a remote window's over SSH does, and the view sat on an old state. If the
  whole state does not come either, it asks again after 20 dropped deltas, then 40, and so on.
- A congested remote connection holds one push per window and session (`HeldChats` in
  `src/main/remote/congestion.ts`), and a newer push is merged into it (`mergeChatPush`): keeping only the
  newest lost the changes before it, or the whole state the window was waiting for.
- `chatLifecycle` is the small event every window hears. A tab in a background pane shows no chat and
  is attached to none, but it must still drop a dead terminal or follow a chat that moved.
- A background tab fetches `chatState` when it becomes the active tab.

An exited chat is dropped from `ChatManager` once no window shows it (`ChatService.sweep`). While a
window shows it, `chatState` still answers with its last state, error text included. `errorCode` names the
errors a window does more for than show the words (`ChatErrorCode`); compare it, never the text.

## Take-over

A session runs in one place at a time: two `claude` processes on one session both append to its
JSONL.

- Chat over a terminal: `start` with `takeOver` stops the terminal first. The composer only does
  that when `terminalBusy` says the terminal is idle with no background tasks. A busy terminal gets
  the message typed into it instead.
- Terminal over a chat: `ChatService.resumeInTerminal` stops the chat first.
- A session open in a program Apiary did not start (VS Code, another terminal, a shell tab) is refused by both, with
  `SessionOpenElsewhereError`. The window shows the conflict dialog, whose "Open anyway" passes `anyway`;
  Regent, schedules and the resume after an update are refused and say why.
- `useChatTakeover` reacts to `chatLifecycle`: a session that starts as a chat loses its dead terminal
  tab (the Resume button comes back).
- A session started from "+" keeps its `new:…` pty id in the windows (`ptyOverrides`), so resuming
  its terminal passes that id (`resume(sessionId, ptyId)`) and the claude comes back under the pty
  the tab shows. Its shells are keyed off that pty too, so `PtyManager.kill` keeps a killed pty's
  `cwd`, as an exit does, for `resolveShellCwd`.

## Reload

`ChatService.reload` (`sessionReload`, from a tab's menu and the "/" menu) starts the session's
claude again on the same conversation, so it reads its settings and MCP servers afresh: a running
chat is stopped and started with its model, mode and effort (`restartChat`, shared with
`switchAccount`); a terminal is respawned under the pty its tab shows. It is refused while Claude is
replying, and answers `none` when nothing runs.

## The MCP card (`/mcp`)

Claude Code's `/mcp` is a terminal dialog that stream-json mode cannot draw (sent as a message it
only prints a server count). `/mcp` in a chat, typed or picked from the "/" menu, opens
`McpCard` over the message box instead (`state/chatMcp.ts`, `features/chat/McpCard.tsx`). It reads and drives
the chat's servers with claude's own control requests (`chatMcp`, `main/chat/mcpProtocol.ts`):
status, enable or disable, reconnect, sign in or out. Every request answers with the servers as
they are after it.

- It needs a running chat, so it starts one as a message would, taking over an idle terminal. A
  terminal that is mid-turn keeps the session, and the card says so.
- A sign-in opens the page from a link (a `target=_blank` link opens in the browser of the machine
  the window is on). A remote window's browser cannot reach the work machine's `localhost`
  redirect, so the card takes the address the browser ended on (`mcp_oauth_callback_url`).
- A claude.ai connector is authorised on claude.ai, then reconnected.

## MCP forms (elicitation)

An MCP server can ask the person to fill in a form (an MCP elicitation in form mode). claude
2.1.341 passes it on as a `control_request` `elicitation` (`mcp_server_name`, `message`,
`requested_schema`, `property_order`); `elicitationRequestOf` (`src/main/chat/protocol.ts`) reads it
into `ChatState.elicitations`, every property a text field (a non-string property's value is sent
back as a string). `ElicitationCard` answers it through `chatElicitationAnswer`, which writes
`elicitationReply` (`{ action, content }` in a `control_response`); main sends back only the form's own
fields. A `control_cancel_request` for its id, the end of the turn or the process exiting removes it.

## A new session that opens in the chat

With `newSessionsInChat` (and `transcriptChat`) on for its agent (`opensNewInChat` in
`src/shared/settings/providerOptions.ts`), a session started with no surface named (a "+", a new worktree,
File > New Session in Folder) opens in the chat. Where the agent's terminal has its session from the start
(`ProviderLaunch.namesSession`, OpenCode), there is no pending tab: `TerminalService.startNewSession` starts it as a
chat, with no terminal. For the others it is a pending tab with
`inChat`: its Chat tab is `PendingChat`, a first-message box over the new terminal, and the message
goes to that terminal (`sendPrompt`). No chat can run yet, as claude has written no session to resume. When the tab follows the session (the workspace action session/follow), it lands on its Chat tab, and the
composer takes the terminal over from the next message, as for any session with an idle terminal.

## `/clear` adoption

`/clear` makes `claude` continue the chat on a new session id.

1. `ChatSession` mints the new `SessionId` (after the UUID check) and the manager re-files the chat
   under it. The state now names `previousSessionId`.
2. `ChatService.onChanged` remembers the new id in `adoptions` and sends the state to both keys.
3. `claude` writes the new session's file only with its first message. When the scan has found it,
   `adoptSessions` marks it imported, so it is part of the library even in a folder without
   auto-import. Once adopted, it stays adopted: archiving it later is not undone.
4. `useChatTakeover` waits on the tree (`treeStore.onChanged`) for the new session, then dispatches
   the workspace action chat/follow, which moves the tab onto it.

Why per window: [ADR-0015](../adr/0015-chat-state-delivered-per-window.md).

## Hiding tool calls

`Transcript` can draw the conversation without its tool calls. `withoutToolCalls`
(`src/shared/chatTimeline.ts`) drops every `tool_use` and `tool_result` block, and a message left
with nothing, from the file's messages and from `ChatState.live`, before `chatItems` pairs them; the
background-task and turn status still read the unfiltered messages. Whether it applies is
`useChatSettings` (`src/renderer/state/chatSettingsStore.ts`): the library's `hideToolCallIo`
default, unless overridden by a per-chat choice for that session. Both are library state
(`src/shared/libraryState.ts`, [library-state](library-state.md)), kept by main on the machine the
session is on, so a remote window shows the work machine's choices. A permission prompt is not a
tool call box and always shows.

## Tests

- `tests/fixtures/fake-claude-chat.mjs` speaks the protocol, for integration and e2e.
- `tests/unit/chatProtocol.test.ts`, `tests/unit/chatService.test.ts` (take-over, pruning, delivery),
  `tests/unit/chatSpawnError.test.ts`, `tests/integration/chatManager.test.ts`.
- `tests/component/transcriptChat.test.tsx`, `tests/e2e/transcriptChat.spec.ts` (including `/clear`).
- `tests/component/toolIoToggle.test.tsx` and `tests/unit/chatTimeline.test.ts` for hiding tool calls.
- The contract suite (`tests/contract/clauses/chat.ts`) runs a chat against the fake and against real
  main (with `tests/fixtures/fake-claude-chat.mjs`): start, send, mode, stop, who hears `chatChanged`
  (only a window that attached the session) and `chatLifecycle` (every window), and that an ended chat
  is forgotten once no window shows it.
