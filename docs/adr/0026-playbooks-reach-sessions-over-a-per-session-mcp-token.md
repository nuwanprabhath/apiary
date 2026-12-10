# ADR-0026: Playbooks reach sessions as MCP tools with a form, over a per-session token

- **Status:** Accepted
- **Context:** The maintainer pastes the same instructions into sessions at known moments (an MR
  opened, reviewers added) and wants them kept in Apiary per GitLab project, followed by the agent
  when the moment comes, with the fill-ins asked each time and the follow visible.
- **Decision:** A session whose `origin` is a GitLab project with enabled playbooks is launched with
  `--mcp-config` naming Apiary's playbooks server (its own instance of `main/mcp/httpServer.ts`)
  and a token for that one session. `following` answers `input_required` with an elicitation form
  (protocol 2026-07-28); the result's first line is a header the timeline reads.
- **Alternatives tried:** MCP skills (spike on Claude Code 2.1.341, a Pro account): the client
  declared no skills capability and never asked for the server's skills, even with `disableDirectMcpSkills:
  false`; the binary gates them behind organization policy. Tools plus elicitation worked in the
  terminal, in a stream-json chat and (auto-cancelled) in `-p`.
- **Consequences:** Every `claude` launch site asks `PlaybookLaunch.prepare`; a session started
  before its project's first playbook gets them at its next start. Do not move the token onto the
  command line or into the prompt.
- **Enforced by:** `tests/unit/architecture/claudeStartsWithPlaybooks.test.ts`;
  `tests/integration/playbooks/`; `tests/claude-compat/playbooksCompat.test.ts` (live, before each release).
