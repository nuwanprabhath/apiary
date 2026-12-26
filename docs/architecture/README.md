# Architecture docs

Cross-cutting topics that span main, shared and renderer, split out of the old monolithic
`CLAUDE.md` (see [ADR-0004](../adr/0004-claude-md-restructure.md)). Root `CLAUDE.md` is always
loaded; these and the nested `CLAUDE.md` files below load only when relevant.

| Topic | Doc |
| --- | --- |
| Multi-window ownership, relaunch persistence, tab registry | [windows-and-tabs.md](windows-and-tabs.md) |
| Activity status (running/waiting/idle/stopped) classification | [activity.md](activity.md) |
| Which Claude session a terminal is on | [session-following.md](session-following.md) |
| Slack desk: a message in the channel to Regent, the sessions it drives and back | [slack-desk.md](slack-desk.md) |
| Proactive Regent: what it may write, the gate, the turn guard, read-only investigations, privacy | [proactive-regent.md](proactive-regent.md) |
| Chat mode: `ChatService`, protocol, per-window delivery, take-over, `/clear` | [chat.md](chat.md) |
| Providers: the adapter and its parts, the registry, journals, one live surface per conversation, switching and the note, adding a provider | [providers.md](providers.md) |
| Slack connection: setup, polling, one channel per machine | [../slack.md](../slack.md) |
| Memory kills: each child in its own scope, kills classified, residents restarted, Regent told | [memory-resilience.md](memory-resilience.md) |
| The three trust-boundary rules, in full | [boundaries.md](boundaries.md) |
| Viewer state vs library state, and what a remote window mirrors | [library-state.md](library-state.md) |

Non-architecture cross-cutting docs, one level up:

| Topic | Doc |
| --- | --- |
| Why the native-module ABI trap no longer applies | [../testing.md](../testing.md) |
| `ELECTRON_RUN_AS_NODE` and "measure before fixing" | [../debugging.md](../debugging.md) |
| Build/packaging internals (not in the user README) | [../packaging.md](../packaging.md) |
| Lightweight ADRs for decisions with a rejected alternative | [../adr/](../adr/) |
| Historical specs and plans (code wins on conflict) | [../history/](../history/) |

Nested `CLAUDE.md` files, for reference (each loads automatically when Claude Code reads a file in
its directory — see root `CLAUDE.md`'s "Where the rest lives"):

`src/main/CLAUDE.md`, `src/main/chat/CLAUDE.md`, `src/main/pets/CLAUDE.md`,
`src/main/pty/CLAUDE.md`, `src/main/search/CLAUDE.md`, `src/main/statusBar/CLAUDE.md`,
`src/main/store/CLAUDE.md`, `src/main/update/CLAUDE.md`, `src/main/plugins/CLAUDE.md`,
`src/main/log/CLAUDE.md`, `src/renderer/CLAUDE.md`, `src/renderer/state/CLAUDE.md`,
`src/renderer/features/chat/CLAUDE.md`, `src/renderer/features/pets/CLAUDE.md`,
`src/shared/theme/CLAUDE.md`, `src/shared/pets/CLAUDE.md`, `tests/CLAUDE.md`.
