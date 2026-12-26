# src/main/providers: the agents behind one adapter

Read with root CLAUDE.md. What each part does, journals, switching and adding a provider are in
[`docs/architecture/providers.md`](../../../docs/architecture/providers.md); this is what to know before
editing the files here.

## Rules

- **Ask the adapter, not the name** (the lint rule `no-agent-by-id` refuses a comparison with an id elsewhere). The rest of main reaches an agent through `ProviderRegistry`. A part
  that is `null` does not exist: refuse in words (`capabilityRefusals.ts`), never with a stub.
- **What it can do is `registry.capabilities(id)`**, not the descriptor's table: the running program may have
  said it can do less.
- **An agent's code speaks its program's ids** (`agent.ts`), the rest of main Apiary's (`types.ts`). Only
  `agentAdapter.ts` turns one into the other, and checks what no agent may skip: the id's pattern, the restrictions and a fork it cannot make. Do not check an
  id again in an agent's code, and never put one in a log or a process's `owner`: which guard is for what is in the doc.
- **An agent read from its own files (no journal) must use UUIDs**: the file's name is the session's id there.
- **"Is it running?" has one answer, `RunningSessions.look()`** (`runningSessions.ts`): one reading of the processes for
  every agent, for the running marks, a start, a removal and a move. Never read the processes for one agent alone.
- **"Cannot tell" is not "none running".** `RunningNow.knows` and a scan that failed (`null`) say so.
- **`providers/` never imports `chat/`.** Claude's chat is `src/main/chat/claudeChat.ts`, handed to its
  adapter by `src/main/app/providersContainer.ts`, over the list in `src/main/app/agents.ts`.
- **One surface sends to a conversation.** agy locks nothing, and two that send lose a turn. A load only reads, beside a terminal too (measured: no turn lost, the terminal kept its memory).
  A new way to start or load one asks `ConversationSync` first.
- **Apiary drops no message because agy lost it.** A load is reconciled (`journal/lost.ts`), and the chat
  says so in a note (`journal/loadNote.ts`). Only an erase shortens a journal.
- **A chat never runs in a permission mode its agent did not take** (`acp/acpSettings.ts`, `codex/opening.ts`).
- **`acp/` names no agent.** What only one does goes in its `dialect.ts`.
- **What two engines do is written once, in `program/`**: starting and stopping a chat (`programChat.ts`), and every sentence more than one of them says (`words.ts`).
- **Only the official program.** No token is read. Apiary runs an agent's own program and its documented commands
  (`agy acp`, `codex app-server`, `opencode acp`, each in a terminal), and never calls its service itself.
- **Every short run goes through `ShortLivedRuns`** (an agent's program: `program/programRuns.ts`), which ends what is still running when Apiary quits.
- **A Claude helper reads another agent's session only when `helpersMayRead` says so** (`helperAccess.ts`),
  asked at each read.

## Tests

- `tests/unit/providers/` on an agy the test scripts line by line (`tests/fixtures/scriptedAgy.ts`), and
  `tests/conformance/antigravity.test.ts` on `tests/providers/antigravity/fake.mjs`, which acts any turn.
- Codex was never run: its shapes are from its documentation (`tests/providers/codex/`). Do not state one as measured.
- What agy does is measured, not assumed: `npm run test:agy-compat` checks the installed one. A new fact
  about it gets a recording in `tests/fixtures/agy/` or a case there.
