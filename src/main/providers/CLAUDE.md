# src/main/providers: the agents behind one adapter

Read with root CLAUDE.md. What each part does, journals, switching and adding a provider are in
[`docs/architecture/providers.md`](../../../docs/architecture/providers.md); this is what to know before
editing the files here.

## Rules

- **Ask the adapter, not the name.** The rest of main reaches an agent through `ProviderRegistry`. A part
  that is `null` does not exist: refuse in words (`capabilityRefusals.ts`), never with a stub.
- **`providers/` never imports `chat/`.** Claude's chat is `src/main/chat/claudeChat.ts`, handed to its
  adapter by `src/main/app/providersContainer.ts`.
- **One surface sends to a conversation.** agy locks nothing, and two that send lose a turn. A load only reads, beside a terminal too (measured: no turn lost, the terminal kept its memory).
  A new way to start or load one asks `ConversationSync` first.
- **Apiary drops no message because agy lost it.** A load is reconciled (`journal/lost.ts`), and the chat
  says so in a note (`antigravity/loadNote.ts`). Only an erase shortens a journal.
- **A chat never runs in a permission mode agy did not take** (`antigravity/acpSettings.ts`).
- **Only the official program.** No token is read and nothing but `agy acp`, `agy` in a terminal, and its
  printed commands is used.
- **Every short run goes through `ShortLivedAgy`**, which ends what is still running when Apiary quits.
- **A Claude helper reads another agent's session only when `helpersMayRead` says so** (`helperAccess.ts`),
  asked at each read.

## Tests

- `tests/unit/providers/` on an agy the test scripts line by line (`tests/fixtures/scriptedAgy.ts`), and
  `tests/integration/providers/` on `tests/fixtures/fake-agy.mjs`, which replays recordings.
- What agy does is measured, not assumed: `npm run test:agy-compat` checks the installed one. A new fact
  about it gets a recording in `tests/fixtures/agy/` or a case there.
