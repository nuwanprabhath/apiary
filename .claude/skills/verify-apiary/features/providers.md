# Agent providers (Claude Code and Google Antigravity)

Sessions of Google Antigravity (`agy`) run beside Claude's, as chats and terminals. It is off until
switched on in Settings → Providers; Codex is listed and not available. With Claude alone, nothing
about providers shows anywhere outside Settings.

## Sub-features

- Settings → Providers (`providers-section`): a `provider-block-<id>` each, with `provider-switch-<id>`,
  `provider-state-<id>` ("Ready" and the version, "Not found", …), `provider-path-<id>` with
  `provider-check-<id>`, `provider-model-<id>`; `provider-default` is which agent new sessions use.
- Badges (`.provider-badge[data-provider]`: CC in a square, AG in a circle) on tabs, sidebar and
  Active rows, only while a second provider is on.
- The "+" of a folder is then a menu: New Claude session here, New Antigravity session here, each as
  a terminal or a chat.
- The agent chip (`composer-agent`, `composer-agent-<id>`) left of the model pill: another agent opens
  the switch popup (`provider-switch-dialog`): `handover-text` holds the note, `handover-writing` while
  Claude writes a better one, `handover-continue`, which closes it; `notification[data-kind="progress"]`
  shows until the new chat is ready. A linked chat opens in the same place, with
  `handover-message` folded at the top and `session-link-back` to the old one, which is unchanged.
- One surface sends to a conversation. The chat of a session running in an Antigravity terminal shows
  `transcript-in-terminal`; its text shows there, read again after each turn; sending ends the terminal and carries on in the chat.
  `resume-button` goes back.
- An Antigravity chat at work looks like `agy`: the braille glyph (`[data-busy-animation="braille"]`,
  whatever Settings → Themes says) and "Generating…"; a finished turn is "Worked for …" beside a still cell.
- A second usage meter in the status bar, from `agy usage`.

## How to get to it (user POV)

Settings → Providers → "Use Antigravity". Then "+" beside a folder, or the agent chip in any chat's
composer, or "Continue with …" in a tab's menu.

## Driving it with `launchApiary`

- Seed `settings: { transcriptChat: true, providers: … }` from `FAKE_PROVIDER_SETTINGS`
  (`tests/fixtures/fakeProviders.ts`): both programs are fakes. The harness refuses any other program.
- `FAKE_AGY_SAMPLE` picks which recording `tests/fixtures/fake-agy.mjs` replays; it answers by method,
  not by text. `APIARY_FAKE_AGY_LOG` keeps what it was sent: check that, not only the screen.
- Shipped drive: `features-1-127`. e2e: `providers.spec.ts`. Against the installed `agy`:
  `npm run test:agy-compat` (spends its quota; ask first).

## Gotchas

- A real `agy` needs `APIARY_LIVE_AGY=1`. Its terminal first asks "Do you trust the contents of this
  project?"; Enter confirms. Its conversations stay in its own data folder after the drive.
- The fake's terminal is a recording: its conversation matches no session, so its tab keeps its folder's name.
- `agy` writes under the system temp folder without asking, even in Manual: use a command, not a file,
  to see a permission card.
- The window is never narrower than 900 px; split it to see a badge in a narrow pane.
