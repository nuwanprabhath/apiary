# src/renderer/features/chat: the chat transcript's parts

Read with root CLAUDE.md. The path of a chat across main and renderer is in
[`docs/architecture/chat.md`](../../../../docs/architecture/chat.md). This folder draws the
conversation as the VS Code extension does; it holds no chat state of its own.

## What lives here

- `ChatTimeline.tsx`: the conversation, the pinned latest prompt, thinking rows, queued messages.
- Another Claude session's message (a subagent reporting back; `origin.kind: 'peer'` in the file) is a
  `peer_message` block and a `peer` item, drawn by `src/renderer/ui/message/FoldedMessage.tsx`, folded when long. So is a
  skill's instructions (`isMeta` with a `sourceToolUseID`): a `loaded_context` block and a `loaded` item.
- `AsideCard.tsx`: a session's side questions (`/btw`), a thread over the message box with its own
  box for follow-ups, where Up and Down recall the thread's questions (`ui/useSentHistory.ts`, as in every
  message box); the thread is kept per session in `uiState` (`readAsideThread`), so `/btw` alone reopens it. Claude Code's own `/btw` is not
  available in stream-json mode, so `/btw <question>` in a chat never reaches it: `state/chatAside.ts`
  asks main (`chatAside`), which answers from a forked, unsaved `claude -p` of the session
  (`ChatService.askAside`). Nothing is sent to the chat, so it works mid-turn. In a terminal
  session the message goes to the terminal, whose Claude Code has `/btw` itself.
- `McpCard.tsx`: the chat's MCP servers (`/mcp`), a card over the message box like the side
  question's; its state is `state/chatMcp.ts`. The "/" menu lists `/mcp` as Apiary's own command,
  and a command typed in full is the first row, so Enter on `/mcp` is never an action that mentions MCP.
- `ToolCall.tsx`: one tool call (status dot, IN box, OUT box). `PermissionCard.tsx`: Claude asking
  to use a tool, in the conversation. An agent that sends its own `options` has those as the buttons, in its
  words; one of a kind Apiary does not know is shown, said to be unknown, and never focused or drawn as the main one.
- `ElicitationCard.tsx`: an MCP server's form (`ChatState.elicitations`, any server, in form mode),
  in the permission card's place: one text field per property with its default, Accept, Decline;
  Escape declines. It leaves when main drops the form (answered, `control_cancel_request`, exit).
- `FollowingRow.tsx`: a playbook being followed (a `following` ChatItem; `followingCalls` in
  `src/shared/chatTimeline.ts`), in the chat and, through `FollowingCallContext` in
  `src/renderer/ui/message/MessageRow.tsx`, in the transcript view (only a `following` call reads that
  context, rows read the fixed `DrawsFollowingContext`, so an arrival re-renders no memoized row); kept when tool calls are hidden.
  Its "Send the new version" goes through the message box's own send (`requestSend` in
  `state/sendRequests.ts`, taken by the composer's `useRequestedSend`). The playbooks chip beside
  the model button is `features/transcript/PlaybooksChip.tsx`.
- `ModeMenu.tsx` (permission mode), `ModelPicker.tsx` (the model button, context ring) and its
  `ModelMenu.tsx` (models, their filter box, effort scale), `CommandPalette.tsx` (the "/" menu), `usePopover.ts` (open and close for those three).
- `AgentChip.tsx`: the agent chip in the message box (which provider the chat runs on; its menu offers the
  switch). `QuietNotice.tsx`: a provider's quiet period, shown in place of the working line. `WorkingLine.tsx` says when the agent will try again by itself (`ChatState.retry`). `TurnEnding.tsx`:
  how a turn ended (done, interrupted, a limit, a refusal, a failure). `ChatError.tsx`: a chat's error, with the
  way on its `errorCode` names (a new session, or setting the program up). Providers are in [`docs/architecture/providers.md`](../../../../docs/architecture/providers.md).
- `WorkingLine.tsx` (the line under the conversation while the agent works), `AgentBusyGlyph.tsx` (the
  glyph it and the cards draw: `src/renderer/ui/BusyGlyph.tsx`'s animation chosen in Settings → Themes,
  or the agent's own; per provider as `busy` in its `src/shared/providers/` descriptor, with its words), `ChatStatus.tsx` (background
  tasks, last turn, recap), `useCopyOnSelect.ts`.

- `AccountSwitchPrompt.tsx` (`AccountSwitchHost`, mounted by `DialogHost`): the "Claude is still
  replying" question and the watchers behind "Switch when it finishes"; the state is
  `state/accountSwitch.ts`, busy-ness is `state/sessionBusy.ts`. The "/" menu's Account row is a
  `PaletteAction` with `opensList` (`paletteActions.ts`, `useAccountList.ts`, `AccountOptions.tsx`).

The message box itself is `features/transcript/Composer.tsx`; the pure merge of streamed and
persisted messages is `src/shared/chatTimeline.ts`.

## The sanctioned way

- **Read the chat with `useChat(sessionId)`** from `src/renderer/state/chatStore.ts`. Never call
  `window.apiary.chat*` from a component (`bridge-via-state`); the store attaches the session to
  this window when the first reader arrives and detaches with the last.
- **Act on a chat with the commands in `chatStore.ts`** (`interruptChat`, `answerChatRequest`,
  `setChatModel`, ...). They follow the error policy in
  [`src/renderer/state/CLAUDE.md`](../../state/CLAUDE.md). The composer awaits `startChat` and
  `sendChat` so a failure keeps its text.
- **A menu or list uses the `ui/` primitives** (`Menu`, `Listbox`, `Popover`) for roles and keys; do
  not write `role="menu"` here (`roles-via-primitives`).
- **Hiding tool calls is a filter before the draw**, not a flag on `ToolCall`: `withoutToolCalls`
  runs in `Transcript`, and `useChatSettings` (`state/chatSettingsStore.ts`) reads the per-chat
  setting that overrides the global default. Do not add a second "hidden" path inside the rows.
- **New chat data** starts in `ChatState` (`src/shared/domain/chat.ts`) and the reducer in
  `src/main/chat/protocol.ts`; then draw it here.

## Tests

- `tests/component/transcriptChat.test.tsx`: the whole chat UI against `fakeApiary.ts` (keyboard and
  focus of the menus, effort scale, command palette).
- `tests/component/copyOnSelect.test.tsx`, `tests/component/messageRowMemo.test.tsx`.
- `tests/unit/chatTimeline.test.ts` for the pure merge; `tests/e2e/transcriptChat.spec.ts` for the
  real app with `tests/fixtures/fake-claude-chat.mjs`.

## Pitfalls

- **A background tab shows no chat and gets no pushes.** It fetches `chatState` when it becomes the
  active tab. Anything that must hear about every chat uses `onChatLifecycle`, not `useChat`.
- **A streaming chat pushes about 8 times a second.** Keep rows memoised and read only your
  session's key; a selector must return a stable value.
- **A queued message shows once.** Claude writes a taken-in message to the file before it confirms,
  so `stillQueued` hides a queued entry once your message has reached the transcript. **Send now**
  (`sendChatNow`) writes the message at once when Claude is idle; when busy, main stops the turn and
  writes it at that turn's `result` (`src/main/CLAUDE.md`). Either way the row goes when Claude echoes
  the message back.
- **Selecting text must not open a clipped box.** A click that ends a selection is not a request to
  expand; the tool boxes are not buttons so their text stays selectable.
- **Thinking text is often absent.** Claude Code keeps only a signature, so a thinking row may say
  only that Claude thought, and for how long.
- **The message box takes a terminal over only when it is idle.** A busy terminal (mid-turn, or with
  background tasks) gets the message typed into it. Claude Code takes it in only at its next tool
  result, so until the file has it the view shows it as "Queued in the terminal"
  (`state/terminalQueue.ts`, matched off by `stillQueued` like the chat's own queue).
- **A mode or model chosen before the chat runs is the start option**, not a command.
