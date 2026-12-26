# src/main/driving: acting on sessions for someone not at the keyboard

Read with root CLAUDE.md. `SessionDriver` (`sessionDriver.ts`) is what Regent will act through: send a
message to a session, start a new session (optionally in a new worktree) with a first message,
interrupt, answer a permission request, and report what watched sessions do (`SessionEvent`).
`app/drivingContainer.ts` (`createDriving`) injects everything it needs; this folder imports only
`chat` and `log`.

## Rules

- **A driven session runs as a chat** (`ChatService`) when it can be: only a chat can be answered
  and watched cleanly. A closed session, or a terminal at rest, is started as a chat (the chat takes
  the terminal over, `start(id, { takeOver: true })`) and sent to.
- **Folders are opaque ids** (12 hex characters of the SHA-256 of the path). No method takes or
  returns a path; an unknown id is an error naming it.
- **A terminal mid-turn gets the message pasted in at once** (`typeIntoTerminal`, which is
  `TerminalService.sendPrompt`, the chat box's path), and claude takes it in when the turn ends;
  `send` resolves `'typed'`. Taking it over would kill the turn, and waiting for it to end dropped
  messages to sessions busy for long stretches.
- **A session open in a claude Apiary did not start gets nothing.** `ChatService.start` throws
  `SessionOpenElsewhereError` and `send` resolves `{ elsewhere: { where, status } }`; every caller says
  so and never reports it as sent. `sendToFork` is the way to go on: a new session that starts from a
  copy of it, with the original untouched.
- **A terminal's turn end is a `turn-ended` event too**, for a watched session in one of Apiary's
  terminals or open in another program. `terminalTurns.ts` looks at Claude Code's session files every
  2 s while something is watched and reports busy to idle once it has stayed idle for 1.5 s, with the last
  answer from the transcript. While a chat runs the session, only the chat reports. A turn already
  over when the watch began is not reported, and one shorter than a look can be missed.
- **A new session is `claude --session-id <uuid>`** (`ChatService.startNew`); a restart of it resumes.
  The store learns of it only when its file is scanned, so `startSession` waits (60 s) and asks the
  catalog to refresh.
- **Watching is observation only**: the driver diffs the states `ChatService.onState` hands it. A
  `/clear` moves a watch to the new id (`moved`). `answer` marks a request as the driver's own, so
  its disappearance is not `permission-gone`.
  `startSession` watches the new session itself, before its first message goes: its first turn
  can end before the store knows the session, when `watch` would refuse the id.
- **`sent` hears how each message went** (`SendResult`, or `{ failed }`), with Regent's own text and no label, for `send`,
  `startSession` and `sendToFork`. `desk/sentMessages.ts` keeps the record; the driver keeps none.
- **Event text is data.** `turn-ended.text` is a session's words cut to 6000 characters; whoever
  forwards it treats it as untrusted. The log gets ids and counts, never text.

## Prompt events

A watched session with no live chat (a terminal) is read from its rendered screen by one shared timer
(`every`, 20 s, running only while something is watched). When `classifyActivity` says `waiting`, the driver
emits `{ kind: 'prompt', screen }` (the bottom 40 lines, at most 3000 characters) once per distinct prompt text,
and again after it cleared and came back. `answerPrompt` is Regent's answer: on a terminal it re-reads the screen
and refuses without a prompt, then types a digit (`typeKey`), never text, whose Enter would take the highlighted option; on a chat it
answers the open request. `slackDesk.ts` turns a `prompt` (and a task-less chat `permission`) into a
`[Session prompt]` note for any driven session.

## Tests

`tests/unit/driving/sessionDriver.test.ts` (fake chat, fake clock); `tests/unit/driving/terminalTurns.test.ts`;
`tests/integration/driving/openElsewhere.test.ts` (a real process named `claude` outside Apiary);
`tests/integration/driving/startSession.test.ts` (real services and ptys, `tests/fixtures/fake-claude-chat.mjs`).
