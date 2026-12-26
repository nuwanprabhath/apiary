# Agent providers (Claude Code, Google Antigravity, and the previews Codex and OpenCode)

Sessions of Google Antigravity (`agy`), Codex (`codex`) and OpenCode (`opencode`) run beside Claude's, as
chats and terminals. Each is off until switched on in its page of Settings. Codex and OpenCode carry a
"Preview" tag (`.provider-preview`) wherever they can be chosen. With Claude alone, nothing about
providers shows outside Settings but in the empty sidebar, which names the agents on this computer.

## Sub-features

- Settings → All agents (`settings-nav-providers`, `providers-section`): `provider-default` is which agent
  new sessions use; the choices for all of them (`setting-transcript-chat`, `setting-new-sessions-in-chat`,
  `setting-hide-tool-call-io`, `setting-auto-continue`); a row per agent (`agent-row-<id>`, `agent-state-<id>`,
  `agent-open-<id>`).
- Settings → one agent (`settings-nav-provider-<id>`, `provider-block-<id>`): `provider-switch-<id>`,
  `provider-state-<id>` ("Ready" and the version, "Not found", …), `provider-path-<id>` with
  `provider-check-<id>`, `provider-model-<id>`, `provider-mode-<id>` (the permission mode its chats start in), its own answers (`provider-openAs-<id>`,
  `provider-newInChat-<id>`, `provider-autoContinue-<id>`: "Same as All agents (…)" takes over the shared one),
  `provider-startMenus-<id>`, its accounts and usage meter, and `agent-helpers-read-<id>`. Off, it shows its switch and state only.
- Badges (`.provider-badge[data-provider]`: CC in a square, AG in a circle, CX in a hexagon, OC in a shield) on tabs, sidebar and
  Active rows, only while a second provider is on.
- The "+" of a folder is then a menu: "New <agent> session here" for each agent that is on and not hidden
  from the start menus. Each opens as that agent's page says ("Open new sessions in", `provider-newInChat-<id>`), from the File menu too. In
  the chat, OpenCode's opens in the real chat (`composer-input`): Apiary names its session. The others open on a
  first-message box, `pending-chat`, over their terminal.
  File → New Session in Folder has the same list (`new-session-in-folder-<id>` in the app menu).
- An agent whose program was not found starts nothing and says so. An empty sidebar lists the agents on
  this computer (`agent-here-<id>`), and `agent-here-settings-<id>` ("Set it up") opens such an agent's page.
- Fork in a tab's menu (`context-menu-fork`): Codex has none; OpenCode's opens a chat named "fork: …".
- The agent chip (`composer-agent`, `composer-agent-<id>`) left of the model pill: another agent opens
  the switch popup (`provider-switch-dialog`): `handover-text` holds the note, `handover-writing` while
  Claude writes a better one, `handover-continue`, which closes it; `notification[data-kind="progress"]`
  shows until the new chat is ready. A linked chat opens in the same place, with
  `handover-message` folded at the top and `session-link-back` to the old one, which is unchanged.
- An agent switched off keeps its sessions, to be read: `agent-off-note` in place of the box, and "Switch on…".
- One surface sends to a conversation. The chat of a session running in an Antigravity terminal shows
  `transcript-in-terminal`; its text shows there, read again after each turn; sending ends the terminal and carries on in the chat.
  `resume-button` goes back.
- An Antigravity chat at work looks like `agy`: the braille glyph (`[data-busy-animation="braille"]`,
  whatever Settings → Themes says) and "Generating…"; a finished turn is "Worked for …" beside a still cell.
- Usage meters of the other agents in the status bar ([status-bar.md](status-bar.md)); what does not fit is behind `status-more-usage`.

## How to get to it (user POV)

Settings → Antigravity → "Use Antigravity". Then "+" beside a folder, or the agent chip in any chat's
composer, or "Continue in …" in a tab's menu.

## Driving it with `launchApiary`

- Seed `settings: { transcriptChat: true, providers: … }` from `FAKE_PROVIDER_SETTINGS`
  (`tests/fixtures/fakeProviders.ts`): every program is a fake. The harness refuses any other program.
- `FAKE_AGY_SAMPLE` picks which recording `tests/fixtures/fake-agy.mjs` replays; it answers by method,
  not by text. `APIARY_FAKE_AGY_LOG` keeps what it was sent: check that, not only the screen.
- For Codex and OpenCode use `drives/agents.ts`: `stage()`, `launchWithAgents(stage, ['codex', …])`, and
  `codex.script` / `openCode.script` for what the next message makes them do; any other message is
  answered "Heard: …". Check `complaints()` at the end: what the stand-ins would have refused.
- Shipped drives: `features-1-127`, `features-2-1` (both previews), `features-2-1-chats` (OpenCode's new sessions in
  the chat, an `agy` elsewhere, Antigravity switched off), `features-2-1-remote` (Claude not found). e2e: `providers.spec.ts`. Against the installed `agy`:
  `npm run test:agy-compat` (spends its quota; ask first).

## Gotchas

- After "New <agent> session here", wait for the new tab (`session-tab` count, or the agent's name in
  `composer-agent`) before typing: until it comes forward, `composer-input` is the old tab's.
- A real `agy` needs `APIARY_LIVE_AGY=1`. Its terminal first asks "Do you trust the contents of this
  project?"; Enter confirms. Its conversations stay in its own data folder after the drive.
- The fake's terminal is a recording: its conversation matches no session, so its tab keeps its folder's name.
- `agy` writes under the system temp folder without asking, even in Manual: use a command, not a file,
  to see a permission card.
- The window is never narrower than 900 px; split it to see a badge in a narrow pane.
