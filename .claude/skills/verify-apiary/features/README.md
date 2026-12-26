# Feature map

One file per user-facing feature. Each says what the feature is, how a user reaches it, how to
drive it with `launchApiary`, and what end state proves it works. Test ids come from the e2e spec
named in each file; when one stops matching, that spec is the place to look first.

| Feature | File | e2e spec it mirrors | Shipped drive |
| --- | --- | --- | --- |
| Sessions sidebar and search | [sessions-and-search.md](sessions-and-search.md) | `sidebar.spec.ts`, `search.spec.ts`, `pinning.spec.ts` | `doctor` (boot and list only), `release-1-39` (pin from the menu), `features` (search, pin, the Active section, the row menu), `features-1-104` (Open existing worktree…), `features-1-121` (the row's split button) |
| Panes, tabs and terminals | [panes-and-terminal.md](panes-and-terminal.md) | `paneLayouts.spec.ts`, `terminal.spec.ts` | `release-1-39` (the toggle, the one-row header), `features` (a shell, a layout preset), `features-1-89` (long-titled tabs at their cap), `features-1-91` (MR and issue links in the title), `features-1-104` (Rename… in the tab menu), `features-1-108` (a click beside xterm's rows focuses the terminal), `features-1-113` (the close-window confirm, the terminal menu), `features-1-121` (a session open in another program), `features-1-125` (the joined tab, the still background mark, a folded pane's glow) |
| Transcript chat | [transcript-chat.md](transcript-chat.md) | `transcriptChat.spec.ts` | `release-1-39` (message times, folding the box), `features` (a background task, the "/" actions), `features-1-91` (a terminal's heads-up note in the chat), `features-1-104` (a compaction summary, an answered question with tool calls hidden, a suggestion, a terminal question), `features-1-116` (auto continue: a chat's own row, the pill) |
| Settings | [settings.md](settings.md) | `settings.spec.ts` | `features` (settings search, themes, accounts), `features-1-89` (the Slack section, the settings version), `features-1-108` (Cancel asks before dropping an open edit), `features-1-113` (General's close-confirm and login toggles), `features-1-116` (auto continue found by search) |
| Themes | [themes.md](themes.md) | `themes.spec.ts`, `themeGenerator.spec.ts` | `features` (the section), `features-1-113` (Matrix applied), `features-1-125` (Light, kept over a restart) |
| Pets | [pets.md](pets.md) | `pets.spec.ts` | `pets` |
| Resident agents | [residents.md](residents.md) | `residents.spec.ts`, `regent.spec.ts` | `features` (the Regent popup), `features-1-89` (added from Settings, the menu, MR Desk's setup banner, message times), `features-1-91` (a wrapped table, Copy clear of code, find in the popup), `features-1-104` (Scout, erase asks first, reorder, sent history), `features-1-113` (Scout's Tickets: a fold kept over a restart, search into a folded section), `features-1-116` (reply chips, MR Desk's Approve button) |
| Scheduled messages | [schedule.md](schedule.md) | `live/scheduledMessage.spec.ts` (opt-in) | `features` (the dialog from "/") |
| Claude accounts | [accounts.md](accounts.md) | `accounts.spec.ts` | `features` (add an account), `features-1-113` (a sign-in token, sealed) |
| Status bar and usage | [status-bar.md](status-bar.md) | `statusBar.spec.ts` | `features` (usage consent), `features-1-89` (a limit hit turning the meter to 100%, the dashboard, size presets, resize mode), `features-1-104` (Reorder residents from the bar, its height with residents), `features-1-108` (Reset size only away from Compact) |
| Remote windows | [remote.md](remote.md) | `tests/remote/` (Docker) | `features` (the dialog, on a throwaway ssh config), `features-1-116` (a host removed from the list), `features-1-121` (the connecting notice and a failed connect) |
| Privacy (Settings → Privacy) | [privacy.md](privacy.md) | `settings.spec.ts` (privacy steps in the relaunch test) | `features-1-104` (strict mode kept, the purge dialog's items), `features-1-113` (the Scout notes and backlog label) |
| Reference links and hover cards | [references.md](references.md) | none (`tests/component/referencesFeature.test.tsx`) | `features-1-91` (title links), `features-1-104` (MR and pipeline cards, links in a folder with no repository), `features-1-113` (a work-item link's card) |
| Playbooks | [playbooks.md](playbooks.md) | none (`tests/component/playbook*.test.tsx`) | `features-1-108` (the chip and its menu, the pencil, Alt+arrow reorder), `features-1-113` (Refresh's busy state and its toast) |
| Slack connection | [slack.md](slack.md) | none (`tests/integration/desk/`) | `features-1-89` (the section and its status, no token), `features-1-113` (a typed member id sent by Save) |
| Proactive Regent | [proactive.md](proactive.md) | `proactive.spec.ts` | `proactive` (consent with all five, an offer answered from the Offers tab), `features-1-113` (the holiday range), `features-1-121` (status commands) |
| Updates | [updates.md](updates.md) | `update.spec.ts` | `features-1-121` (the banner, the resume switches) |
| Diagnostics | [diagnostics.md](diagnostics.md) | `settings.spec.ts` | `features-1-121` (logging on, a heap snapshot), `features-1-125` (a window's memory line) |
| Agent providers | [providers.md](providers.md) | `providers.spec.ts`, `tests/agy-compat/` (opt-in, live) | `features-1-127` (switched on in Settings, a new Antigravity terminal, a restart) |
