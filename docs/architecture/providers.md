# Providers

Claude Code, Antigravity (`agy`) and Codex sit behind one adapter, so the rest of main, the renderer
and the tests never branch on which agent a session runs. Claude is always on, and
Antigravity is off until the person switches it on in Settings → Providers (`RELEASED_PROVIDERS` in
`src/shared/domain/provider.ts` lists both). One that is not released can be switched on only in a
development or test run that sets `APIARY_PREVIEW_PROVIDERS=1` (`src/main/app/env.ts`, never when
packaged). Codex has an adapter stub only (`src/main/providers/codex/index.ts`) and starts nothing.

## The registry

`ProviderRegistry` (`src/main/providers/registry.ts`) is the only way the rest of main reaches a
provider. `src/main/app/providersContainer.ts` builds it with the three adapters and the settings
reader. Its rules, each with a test in `tests/unit/providers/`:

- A provider that is off in settings does not start, whatever it was asked for.
- A provider that is not in `selectable` (the released set, or the preview hook above) stays off
  whatever the settings file says.
- A session's provider is its stored row (`providerOf`); a tab's own provider wins over an unknown row.
- Each report from a running program (`readiness`, `version`, `capabilities`, `models`) is merged in
  and sent to the renderer through `changed`. `ProviderReport` is partial: a report never erases a
  field it does not mention.

Settings live in `src/shared/settings/providers.ts` (`providers`: `{ claude, antigravity, codex }`,
each `enabled`, `binary`, `defaultModel`). A path that is set is used as given; a `null` path means
"find it on the login shell's `PATH`", unless `APIARY_NO_PATH_PROVIDERS` is set (the e2e harness sets
it), in which case a missing path is simply "not found".

## The adapter and its parts

`ProviderAdapter` (`src/main/providers/types.ts`) is one object per provider with a fixed set of
parts. A part that is `null` does not exist for that provider, and every caller checks for it:

| Part | What it does | Claude | Antigravity |
| --- | --- | --- | --- |
| `launch` (`ProviderLaunch`) | the terminal command for a new, resumed or forked session, and what session a terminal is on | `src/main/providers/claude/claudeLaunch.ts` | `src/main/providers/antigravity/launch.ts` |
| `chat` (`ProviderChat`) | a running conversation: `send`, `sendNow`, `interrupt`, `respond` to a card, `ChatSink` events | `src/main/chat/` | `src/main/providers/antigravity/chat.ts` → `acpEngine.ts` |
| `conversations` (`ProviderConversations`) | listing and loading the provider's own conversations | session files | `src/main/providers/antigravity/conversations.ts` |
| `usage` | the limits the provider reports | token file, consent first | `src/main/providers/antigravity/usage.ts` (`agy usage --json`) |
| `handover` (`HandoverWriter`) | writes the note a session carries to another agent | `claude -p` one-shot | `null`: unsupported |
| `journal` | Apiary's own copy of the conversation | none | `src/main/providers/antigravity/acpJournal.ts` |

Antigravity speaks ACP (Agent Client Protocol) over stdio. The shared pieces are in `src/main/providers/acp/`:

- `acpProcess.ts` (`startAcp`): the one place `agy acp` is started, through the login shell with
  `WITHOUT_CLAUDE` (every `CLAUDE*`/`ANTHROPIC*` variable unset), in a process scope of its own.
- `acpClient.ts` (`AcpClient`): JSON-RPC both ways over lines. It knows the framing and no agent. A
  request has a timeout unless it passes `timeoutMs: null` (a prompt lasts as long as its work).
- `acpGuards.ts` and `acpTypes.ts`: what a message must look like before anything reads it.

Antigravity-specific mapping is in `src/main/providers/antigravity/`: `acpEvents.ts` turns
the ACP session update payloads into `NormalizedChatEvent`s (`AcpUpdates`, `configEvents`, `stopReasonOf`,
`errorEnd`, `agyPermissionRequest`, `optionIdFor`), `acpForms.ts` answers permission and elicitation
cards, `acpEngine.ts` is one conversation (the turn, the queue, the silence watch), `acpSettings.ts` tells agy its model, effort and mode, `conversations.ts`
lists and loads, and `runAgy.ts` runs the short commands such as `agy usage --json`.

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

Left to itself agy acts without asking, so `acpSettings.ts` sends the chat's mode before any message and
stops the chat if agy refuses it. In Manual agy still writes files under the system's temporary folder
without asking; elsewhere it asks, and it asks for every command.

## Privacy

- Claude's usage read asks first: it reads the token only after consent (`Consent` in
  `src/main/statusBar/claudeUsage/consent.ts`, [ADR-0019](../adr/0019-claude-usage-asks-before-reading-the-token.md)).
  `agy usage --json` is a program the person installed, asked for by Apiary's usage read
  (`src/main/providers/antigravity/index.ts`); Apiary never reads a token for it.
- Journals hold conversation text. They are in the purge and export targets, and the diagnostic log
  never gets conversation content ([`src/main/log/CLAUDE.md`](../../src/main/log/CLAUDE.md)).
- The stderr of `agy acp` is drained and dropped in `acpProcess.ts`, since it can hold conversation text.
- Apiary never reads a provider's credential store; a signed-out program reports `signed-out` and the
  person signs in with the program itself.

## Testing with the fakes

- `tests/fixtures/fake-agy.mjs` replays recorded ACP transcripts from `tests/fixtures/agy/acp-<sample>.jsonl`,
  chosen by `FAKE_AGY_SAMPLE`. It matches each message the app sends to the next recorded message by
  method name, not by text. `APIARY_FAKE_AGY_LOG` makes it append every line it is sent, so a test can
  check what the program received.
- `tests/fixtures/fakeProviders.ts` (`FAKE_PROVIDER_SETTINGS`): Antigravity points at `fake-agy.mjs`,
  Codex at `fake-codex.mjs`, and Claude has no binary of its own (the launch's `claudeBin` stands in for
  it). Every e2e launch writes these paths, and the harness fails the test if a program that starts is
  not one of them (`tests/e2e/providerPrograms.ts`).
- `tests/e2e/providers.spec.ts` drives the real app against the fake: a Claude terminal beside an
  Antigravity chat, and a switch with an edited note.
- `tests/agy-compat/` runs Apiary's readers against the installed `agy`. It is opt-in (below).

## Live check: `tests/agy-compat`

`npm run test:agy-compat` sets `APIARY_LIVE_AGY=1` and runs `vitest.agy-compat.config.ts`. Without the
variable every test is skipped and no process starts. With it, the run works in a scratch folder with agy's
data in another (`--gemini-dir`), sends two short prompts, and checks the handshake, a streamed turn, a permission card answered, a
conversation loaded again, and `agy usage --json`. It uses `startAgy` and the mapping in
`src/main/providers/antigravity/`, not a copy. On success it writes the version agy reported to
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

1. Add its id to `PROVIDER_IDS` (`src/shared/domain/ids.ts`) and its row to `PROVIDER_TEXT` and
   `ProviderPrefsMap` defaults (`src/shared/domain/provider.ts`, `src/shared/settings/providers.ts`).
   Leave it out of `RELEASED_PROVIDERS`.
2. Write its adapter under `src/main/providers/<name>/` as an object that matches `ProviderAdapter`
   (`types.ts`). A part it does not have is `null`; do not stub it with a function that does nothing.
3. Build it in `src/main/app/providersContainer.ts` and pass it to `ProviderRegistry`. Nothing else in
   main imports the adapter; everything goes through the registry.
4. If it speaks ACP, start it with `startAcp` and talk to it with `AcpClient`; if not, use
   `createExec` for short commands and `spawnLoginShell` for a long-lived one. Never `node:child_process`
   outside `src/main/exec/` (`no-raw-subprocess`).
5. Add a fake under `tests/fixtures/` and a row in `FAKE_PROVIDER_SETTINGS`, so the e2e launch check
   sees its program as a fake.
6. Tests: registry behaviour in `tests/unit/providers/`, wiring in `tests/integration/providerWiring.test.ts`,
   one e2e spec only for the real wiring. Name the provider in `docs/architecture/providers.md`.

Rules that apply and where they are enforced: `ipc-through-registrar` and `construct-in-container`
(root `CLAUDE.md`), `platform-via-ui` in the renderer, and the architecture tests named in the root
map's Providers row.
