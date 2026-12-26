# ADR-0029: Other providers sit behind one adapter

- **Status:** Accepted
- **Context:** Apiary runs more than Claude (Antigravity first). Each CLI offers different things, keeps its
  conversations its own way, and must not change what a Claude-only user sees.
- **Decision:**
  - **D1** Capabilities are a table per provider and surface; what a CLI reports at run time may only narrow it.
  - **D2** Antigravity chat speaks `agy acp`, a terminal runs its TUI, and nothing uses `agy -p`.
  - **D3** `ChatEngine` is the public surface of today's `ChatSession`; Claude keeps its own reducer.
  - **D4** Pruning, file stamps and upserts are scoped by provider.
  - **D5** Apiary keeps its own journal of each non-Claude session, which today's readers read.
  - **D6** Switching provider starts a linked new session with a handover note the person confirms.
  - **D8** Every new key's default equals the behaviour before it. A renamed key gets a migration
    (`claudeBin` became `providers.claude.binary`).
  - **D12** The ACP client is Apiary's own.
  - **D21** A conversation has one live surface at a time, enforced by Apiary.
  - **D22** An existing Antigravity chat always opens by loading it, never by resuming it.
- **Alternatives tried:** `agy -p` with no mode ran a command without asking. Two programs on one
  conversation lost a turn with no error. The published ACP SDK was not adopted: it needs `zod`,
  which the repo does not use.
- **Consequences:** A new provider does not compile until every table keyed by `ProviderId` has its entry, and
  one that cannot enforce a launch's policy refuses it. Do not widen a capability without testing the CLI.
- **Enforced by:** types (`Record<ProviderId, …>`), the `agy-acp-via-acp-process` lint rule and
  `tests/unit/architecture/agyPrintDenied.test.ts`. D1, D6, D8 and D22 are judgment.
