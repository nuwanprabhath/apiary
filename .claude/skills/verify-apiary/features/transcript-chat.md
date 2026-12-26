# Transcript chat

With `transcriptChat` on (or the agent's own `provider-openAs-<id>`), a session's transcript is a chat: a composer sends a message, the reply
streams in with tool calls and permission prompts, without starting a terminal.

## Sub-features

- Composer (`src/renderer/features/transcript/Composer.tsx`; `composer-input`, `composer-send`,
  `composer-stop`, model pill `composer-model-pill`,
  slash commands `composer-commands` / `composer-command-search`).
- A message Regent sent into the session starts `[From Regent]` and is labelled `from-regent` ("From
  Regent"); a person typing that prefix gets `[From Regent?]` and no label
  (`src/shared/domain/chat.ts`). Regent's message to a session whose terminal is busy is pasted into
  the terminal at once (Claude takes it when its turn ends). Every Claude session also has the `escalate_to_regent` tool
  ([playbooks.md](playbooks.md)); the stand-in never calls it.
- Timeline (`chat-timeline`, `chat-user`, `chat-text`, `chat-tool` with `data-status`,
  `chat-permission`, `chat-permission-allow`, `chat-streaming`, `chat-queued`). Every message has a
  `message-time`; a reply's is `.message-time-inline`, floated right on its first line.
- Model and effort (`composer-model-pill` opens `composer-model-menu`, the effort row
  `composer-effort` with `composer-effort-<level>`).
- Folding the box (`composer-collapse`, `aria-expanded`; while folded the textarea is gone and
  `composer-peek` shows "Message <agent>…" or the draft's first line, and unfolds with focus in it).
- "Open in VS Code" in the "/" menu's Actions group (below), shown only when VS Code is available
  and the folder exists; it calls `openInVsCode` for the session.
- History: Up on the box's first line recalls the previous message sent to the session (from its
  file, `sentPrompts`), Down on the last line comes forward, past the newest the draft returns
  (`useSentHistory`). The "/" menu takes the arrows first while it is open.
- Folding the box is per pane (each column's own; `composer-collapse` in one pane leaves the others).
- Claude's questions (`AskUserQuestion`): `chat-question-card` instead of `chat-permission`, one
  `chat-question` per question with option rows, `chat-question-other` (a text field), and
  `chat-question-submit` / `chat-question-skip`. The allow carries `answers` (question text to
  label, multi-select joined with ", "). In the timeline an asked question is a `chat-asked` row
  (`data-status` `pending` / `answered` / `skipped`, `AskedQuestion.tsx`) with the question and,
  once answered, `chat-asked-answer` ("→ Red", also read from the result Claude Code writes after a
  terminal answer); a pending one in a terminal session has `chat-asked-open`. It stays when tool
  calls are hidden.
- A question Claude asks while the session runs in its terminal (Claude Code writes it to the file
  only once answered) shows over the message box: `chat-terminal-question`, with
  `chat-terminal-question-tabs` for more than one question and `chat-terminal-question-open`
  (Answer in the terminal). Main reads it off the screen (`src/shared/terminalQuestion.ts`: the tab
  row, the `❯ 1.` options, and the "Enter to select … Esc to cancel" footer); "Type something." and
  "Chat about this" are left out.
- Claude's suggested next message: after a turn, the empty box shows it greyed
  (`composer-input[data-suggestion]`, placeholder "<text>   (Tab to use)"); Tab fills it in; typing or
  a new turn drops it. Main asks for it (`promptSuggestions` in `initialize`); never a slash or shell
  command.
- A compaction summary (`isCompactSummary`) is one folded row, `compact-summary` ("Summary of the
  earlier conversation", `data-open`, `compact-summary-toggle`), never taken as the first prompt.
  Other folded rows: `loaded-message`, `peer-message`, `scheduled-message`.
- Once the turn is over, a background command left running shows no `chat-working`: only the tasks line,
  and the still `background` mark on the tab and Active row. A background agent keeps them turning.
- Background tasks: `chat-status-tasks` is a button opening a popup of `chat-task` rows
  (`chat-task-elapsed`); opening a row shows `chat-task-output`, read by main
  (`backgroundTaskOutput`) from the file the session's transcript names. A task stopped with
  `TaskStop`/`KillShell` leaves the list.
- Hide tool calls: library state's `hideToolCallIo` (and each chat's `showToolCalls` in
  `chatSettings`), in `library-state.json`, not `settings.json`.

- The "/" menu's Actions group (`composer-action-option`, select one by `data-action`): account,
  reload-session, schedule-message, open in VS Code (`PALETTE_ACTIONS`, `paletteActions.ts`), next
  to Claude's own commands.
- `composer-mode`; permission prompts (`chat-permission-allow`/`-deny`); tool calls
  (`chat-tool-in`/`-out`); background tasks (`chat-status-tasks`, "1 background task running", with
  each agent's model and effort in its popup; `chat-task-stop`, or Delete, stops one).
- A message sent while the session works in its terminal is typed into that terminal, and shows as
  a `chat-queued` row reading "Queued in the terminal" (no Send now) until the file has it.
- Right-click in the chat: "Copy link address" on a link (`context-menu-copy-link`), Copy, and "Copy
  with formatting" (`context-menu-copy-formatted`, written through main's clipboard).
- `#12`, `!34` and pipeline links in messages, and their hover cards: [references.md](references.md).
- `/btw <question>`: a side question in its own card (`chat-aside*`); `/mcp`: the servers card
  (`chat-mcp*`); `/login`: a terminal under the session's account. A session on another account than
  the default shows `chat-account-pill`.
- A brand-new session can start in the chat (`pending-chat`, setting `setting-new-sessions-in-chat`).
- A note Claude Code draws only in its terminal ("Heads up · …", "You should know · …", led by a ✦ up to Claude Code 2.1.340 and by nothing since) shows
  over the message box while the session's claude runs in a terminal: `chat-terminal-notice`, its
  answers `chat-terminal-notice-choices`, and `chat-terminal-notice-open` (Answer in the terminal)
  switching the tab to Terminal. Main reads it off the pty's screen (`src/shared/terminalNotice.ts`)
  and sends it as the tab's `notice` in `activeTabs`. Driven with a stand-in claude that prints the
  note (`features-1-91`); the default stand-in, a shell, never draws one.
- A code block's Copy (`code-copy`) sits over its top-right corner and the code starts below it:
  measure that no line's client rect meets the button at `scrollLeft` 0 and at the far end.
- While the session's claude runs in its terminal, the model button shows the terminal's model and
  effort (from the session file); a chat that takes over keeps it unless another was picked.
- A message pasted in the terminal shows as sent without its `<pasted_content>` tags, and its
  "Queued in the terminal" row goes once Claude takes it in.
- A finished foreground agent is never a background task; only "Async agent launched … agentId:" or
  "running in background with ID:" start one (`src/shared/backgroundTasks.ts`).
- An MCP server's form is `chat-elicitation` (`-accept`, `-decline`); a playbook being followed is
  `following-row` ([playbooks.md](playbooks.md)); a queued message's Send now is `chat-queued-send-btn`.
- Auto continue after a usage limit: the chat settings menu ("/", `composer-commands`) has an
  `autoContinue` row (`composer-setting-option[data-setting="autoContinue"]`, `aria-checked`); the
  footer (`composer-command-footer`) says "On — all chats (Settings)", "Off — all chats", or "this chat only"
  ("all <agent> chats" where the agent's page has its own choice), and
  `composer-setting-reset` drops the chat's own choice. A chat's choice is saved in
  `library-state.json` under `chatSettings`. With only that chat on (All agents' setting off), an
  `auto-continue-pill` sits above the box and opens the menu on its row. A continuation waiting after a
  limit shows `auto-continue-pending` ("Limit reached — continues at …") with `auto-continue-cancel`;
  reaching that needs Claude Code's limit line (the Docker bed `npm run test:autocontinue`, or
  `tests/component/autoContinue.test.tsx`).
- In an Antigravity chat ([providers.md](providers.md)) there is no `/btw`, `/mcp`, `/login`, account pill, auto
  continue, playbooks chip or `chat-queued-send-btn`, and its terminal's questions and notices are not read.
- How a turn ended when it did not end well: `chat-turn-ending`; a long silence: `chat-quiet` with
  `chat-quiet-stop`; `chat-error` reads "<agent> stopped: …", with `chat-continue-new` ("New session") when the conversation is
  gone, or "<agent> was not found." with `chat-set-up`.
- A message left when a chat ends stays as a `chat-queued` row, also after another tab was looked at (in memory
  only). `data-left="unsent"`: "Not sent. It goes with your next message", and it goes first. `data-left="unsure"`
  (written to a claude that was running): "May not have been read", with `chat-queued-send-again`; it is never
  repeated by itself. OpenCode takes one message at a time, so what waits for it is `unsent`.
- While the session's agent is switched off, `agent-off-note` with `agent-off-settings` takes the box's place.

## How to get to it (user POV)

Settings → All agents → "Run sessions as a chat, like the VS Code extension"
(`setting-transcript-chat`); then open a session and type in the box under the transcript.

## Driving it with launchApiary

```ts
import { fileURLToPath } from 'node:url'
const FAKE = fileURLToPath(new URL('<repo>/tests/fixtures/fake-claude-chat.mjs', import.meta.url))
const h = await launchApiary({ claudeBin: FAKE, settings: { transcriptChat: true } })
await importAll(h.page); await h.page.getByTestId('sidebar-refresh').click()
await sidebarSession(h.page, 'Fix CSV export bug').click()
await h.page.getByTestId('composer-input').fill('hello')
await h.page.getByTestId('composer-input').press('Enter')
await expect(h.page.getByTestId('chat-text').last()).toContainText('You said: hello')
```

`fake-claude-chat.mjs` replies by keyword: "permission" asks for a tool permission, "slow" streams
slowly (for Stop), "background" starts a background task, "linger" holds the turn open. Read its
header for the full list.

Proof: the reply in `chat-text`, `view-transcript` still `data-active="true"`, and
`terminal-session` count 0.

`drives/features-1-104.verify.ts` wraps `fake-claude-chat.mjs` to send a `prompt_suggestion` after
each `result` (it sends none itself), seeds a session with a compaction summary and an answered
AskUserQuestion (`extraSessions` with `extraLines`), and draws a question picker from a stand-in
claude in a pty for `chat-terminal-question`.

`drives/features-2-1-chats.verify.ts` makes both kinds of left message: it renames the stand-in away and
back (`unsent`), and kills it during a "slow" reply with a second message sent (`unsure`); the proof is
`APIARY_FAKE_CLAUDE_LOG`, what claude was really given and how often.

## Gotchas

- The stand-in acts on words anywhere in a message: one that says "crash" makes it die.
- `fake-claude-chat.mjs` does not write a resumed session's messages to its file, so after its chat is restarted
  the chat no longer shows what the last one said. With OpenCode and Codex they are back within a second.

- Without `claudeBin: FAKE` the default stand-in is a shell, which does not speak stream-json.
