# ADR-0030: The Claude usage meter asks Claude Code, and Apiary never reads its token

- **Status:** Accepted. Supersedes [ADR-0019](0019-claude-usage-asks-before-reading-the-token.md)
- **Context:** The meter read Claude Code's OAuth token and sent it to an undocumented Anthropic endpoint, after
  asking once. Anthropic's terms keep that token for Claude Code itself, and the endpoint is not a public one.
- **Decision:** Run the installed program: `claude -p "/usage"` with `stream-json` output, no tools, hooks, MCP servers
  or saved session. It calls no model, and its answer carries the limits (`usage_report.rate_limits`). Apiary sees
  numbers and never a token, so the one-time question is gone. Asking still makes Claude Code contact Anthropic, so
  privacy mode holds it as the feature `claudeUsage` ([ADR-0024](0024-gdpr-strict-mode-and-per-feature-consent.md)).
  An Allow given to ADR-0019's question is carried over as that consent, since the purpose and the recipient are the same
  and less is sent.
- **Alternatives tried:** ADR-0019's token read behind consent. The endpoint answered HTTP 429 for hours at a time, most of
  all near a limit, and an expired token gave 401 until Claude Code next ran.
- **Consequences:** Each poll starts a program for 4 to 10 seconds, so there is at most one a minute per account and one
  at a time. Claude Code before 2.1.358 may report nothing. Do not go back to the token to make it faster.
- **Enforced by:** ESLint `claude-sign-in-never-read` (nothing in `src/` names the Keychain item, the credentials file or
  the endpoint, except the file that names an added account's Keychain item to delete it);
  `tests/unit/architecture/privacyGated.test.ts`; `tests/unit/claudeUsageCommand.test.ts`.

See [`src/main/statusBar/CLAUDE.md`](../../src/main/statusBar/CLAUDE.md).
