# src/main/playbooks: playbooks

Read with root CLAUDE.md. A playbook is a saved way of doing something (name, "when", text with
`{{fill-ins}}`, mode, GitLab projects) that Apiary's sessions in those projects follow. Design:
`docs/superpowers/specs/2026-12-10-playbooks-design.md`. The pure model and checks are in
`src/shared/playbooks/`; the renderer reads them through `state/playbooksStore.ts`.

- `playbookStore.ts`: the playbooks.json file in userData, a `JsonStore` (mode 0600: it holds the person's
  instructions and fill-in values) with the playbooks and the last 200 follows of each. A damaged
  entry is dropped, the rest kept.
- `playbookService.ts`: `PlaybookService`, the only writer. A save runs the same `checkPlaybook` the
  editor runs, so the renderer's check is never the only one; main mints the id, stamps `updatedAt`
  and owns `fillIns` (the editor never sends them). A pause is per session and in memory only.
  `onChange` follows every change; `app/playbooksContainer.ts` turns it into `playbooksChanged`.
- `playbookLaunch.ts`: `prepare(cwd, key)` before every `claude` start (terminal resume, respawn,
  fork, new session; chat start, new chat, restart). The folder's `origin` (cached 60 s) must be a
  GitLab project with an enabled playbook; then the server starts (lazily), the session gets a
  token, written with the URL to a 0600 file in the userData folder playbooks/sessions (0700, emptied at
  startup), and the builders in `pty/resumeCommand.ts` add `--mcp-config <file> --allowedTools
  <the three tools> --append-system-prompt <PLAYBOOK_PROMPT>`. The token is never on the command
  line. Keyed by pty id (a new session's `new:` id; `info` finds it from the session id through
  `ptysOnSession`) or by chat session id (`rekey` follows a `/clear`). A pty exit or a chat exit
  (`app/servicesContainer.ts`) releases it: token revoked, file deleted, server stopped with the
  last one. A login gets none (`tests/unit/architecture/claudeStartsWithPlaybooks.test.ts`).
- **Every other session gets the server too**, with or without playbooks: `prepare` returns `playbooks: false` for a project with none, and then only `escalate_to_regent` is listed and allowed, with `ESCALATE_PROMPT` appended. `escalateTool.ts` is that tool; the caller is the token's session (a new session's `new:` terminal has no id yet, so it is told to retry). Storing, delivery to Regent and the answer are `main/escalations/` (wired in `app/escalationsContainer.ts`); Regent's `list_escalations` and `answer_escalation` are `residents/mcp/escalationTools.ts`.
- The IPC calls are scoped `remote` (`main/remote/scopes.ts`): playbooks belong to the machine whose
  sessions use them.
- The diagnostic log gets playbook ids and outcomes only, never the text or a fill-in value.
- Tests: `tests/unit/playbooks/`, `tests/integration/playbooks/`, `tests/contract/clauses/playbooks.ts`.
- Why tools and a form, not MCP skills: [ADR-0026](../../../docs/adr/0026-playbooks-reach-sessions-over-a-per-session-mcp-token.md).
