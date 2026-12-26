# Architecture decision records

Short records for decisions where an alternative was tried (or seriously considered) and rejected —
the content most at risk of being "helpfully" re-proposed by someone who wasn't there for the first
attempt. Use [`template.md`](template.md) for a new one; every ADR ends its body with an "Enforced by:" line naming the check that fails when the decision is broken. Topic docs and nested `CLAUDE.md` files
describe *how things currently work*; an ADR records *why an alternative doesn't*, once, so the
topic doc doesn't have to repeat it.

| ADR | Decision |
| --- | --- |
| [0001](0001-renderer-never-supplies-a-path.md) | The renderer never supplies a filesystem path |
| [0002](0002-cwd-always-from-session-jsonl.md) | A session's cwd always comes from its JSONL |
| [0003](0003-git-porcelain-not-prose.md) | Paths from git come via `--porcelain`, never parsed prose |
| [0004](0004-claude-md-restructure.md) | CLAUDE.md: short root plus co-located docs |
| [0005](0005-no-backdrop-filter.md) | No `backdrop-filter`, anywhere, in glass themes |
| [0006](0006-search-runs-in-worker-thread.md) | Content search runs in a worker thread |
| [0007](0007-gitlab-plugin-shells-out-to-glab.md) | GitLab plugin shells out to `glab`, not the API |
| [0008](0008-layout-presets-not-split-tree.md) | Window layouts are a preset table, not a split tree |
| [0009](0009-prompt-dirtrim-not-ps1-rewrite.md) | Shorten bash's prompt with `PROMPT_DIRTRIM`, not `PS1` |
| [0010](0010-unsigned-macos-build-cannot-self-update.md) | Unsigned macOS build downloads+opens, never self-installs |
| [0011](0011-sanctioned-ways-with-shrink-only-baselines.md) | One sanctioned way per task, checked by a rule, with baselines that only shrink |
| [0012](0012-one-versioned-json-store.md) | Every persisted JSON file goes through one versioned `JsonStore` |
| [0013](0013-renderer-data-layer-stores-and-commands.md) | The renderer reads through `createIpcStore` stores and acts through commands with one error policy |
| [0014](0014-one-composition-root-and-appservice-facade.md) | One composition root builds every long-lived object; `AppService` stays a facade |
| [0015](0015-chat-state-delivered-per-window.md) | Chat state goes only to the windows that show it; lifecycle goes to all |
| [0016](0016-no-end-of-options-for-git-checkout.md) | Refs are checked with `assertNotOption` and `--`, never `--end-of-options` |
| [0017](0017-chat-defaults-to-auto-permission-mode.md) | A chat starts in `auto` permission mode unless Claude Code's settings choose one |
| [0018](0018-pets-render-cache-in-indexeddb.md) | Pet renders are cached in IndexedDB, a second renderer persistence |
| [0019](0019-claude-usage-asks-before-reading-the-token.md) | The Claude usage plugin asks once before it reads Claude Code's token (superseded by 0030) |
| [0020](0020-per-session-accounts-are-linked-config-folders.md) | A session's Claude account is a config folder linked back to the main one |
| [0021](0021-resident-agents-get-tools-over-a-token-scoped-local-mcp-server.md) | Resident agents get Apiary's tools over a token-scoped local MCP server |
| [0023](0023-update-feeds-are-signed.md) | Update feeds are signed with our own key |
| [0024](0024-gdpr-strict-mode-and-per-feature-consent.md) | Privacy mode is on by default, and each background feature needs its own consent |
| [0025](0025-each-long-lived-child-runs-in-its-own-systemd-scope.md) | Each long-lived child runs in its own systemd scope, so a memory kill takes one process |
| [0026](0026-playbooks-reach-sessions-over-a-per-session-mcp-token.md) | Playbooks reach sessions as MCP tools with a form, over a per-session token |
| [0027](0027-terminal-emulation-runs-in-a-worker-thread.md) | Terminal emulation runs in a worker thread, with an in-process fallback |
| [0028](0028-proactive-regent-acts-only-after-yes.md) | A proactive Regent turn acts only through an approved offer or a rule; its shell is removed |
| [0029](0029-other-providers-behind-one-adapter.md) | Other providers sit behind one adapter, with a capability table, a journal of their own and one live surface |
| [0030](0030-claude-usage-is-asked-of-claude-code.md) | The Claude usage meter asks Claude Code, and Apiary never reads its token |
| [0031](0031-an-agent-nobody-ran-ships-as-a-preview.md) | Every agent passes one conformance suite, and one nobody has run ships as a preview |
