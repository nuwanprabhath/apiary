# Status bar and Claude usage

The bar along the bottom of the window (`status-bar`), left to right: window buttons, the activity
indicator, the residents' badges, and at the right end the plugins' items (`status-item-<plugin>-<id>`):
the Claude usage item (5-hour and weekly limits) and `status-item-remote-clients-connected` ("N remote"
while remote windows are connected; `remote-clients` is the Settings row, not the bar item), and, while
Antigravity is on, `status-item-antigravity-usage-usage`.

## Sub-features

- Usage asks first: `status-consent-allow` / `status-consent-deny` before reading Claude Code's
  token (ADR-0019). Declining turns the plugin off (`setting-plugin-claude-usage` unchecked);
  switching it back on asks again.
- The usage item is `status-item-claude-usage-usage` (`usage:<id>` per added account; with two or more
  accounts only the focused session's account shows, or the default account's when none is focused), with `status-item-claude-usage-refresh` beside it. Hover shows
  the tooltip (`status-hover`); a click opens the dashboard (`status-panel`, with
  `status-panel-refresh` and `status-panel-settings`).
- When Claude Code writes "You've hit your 5-hour limit · resets …" (or its session or weekly
  limit) into a transcript after the last
  fetch, that window shows 100% until its reset, and the hover says so. The usage endpoint turns
  Apiary away (HTTP 429) for long stretches, which marks the item stale (a history icon)
  when an earlier fetch succeeded; before any success it reads "Claude: unavailable" (an alert icon).
- Size: right-click the bar for Compact / Comfortable / Tall (22 / 34 / 52 px, `context-menu-tall`),
  Reset size (only when the bar is not at Compact's 22 px), and "Resize by dragging", which shows the handle (`status-bar-resize`, with
  `status-bar-resize-tag`); a double-click on it resets. With two or more residents the menu also has
  "Reorder residents" (`context-menu-reorder-residents`, [residents.md](residents.md)).
- With a resident in it, the bar keeps its pill's room all the time, so it does not change height
  while a resident works (`.status-bar:has(.resident-badge)`); `features-1-104` measures it before,
  during and after the Regent's answers.

- With two windows or more, each `window-button` has `data-activity` and a `.status-dot` while a tab in
  that window runs or waits (not for a background command).
- Antigravity's item reads "<group> N% (reset time)", or "Antigravity: unavailable", from `agy usage`: no
  consent is asked. With two providers' meters each carries a `.provider-badge`; under 700 px they read "N%".

## How to get to it (user POV)

The bar shows whenever it has something to show (an item, a pet, activity, a resident, a second
window). Claude usage is on by default and asks for consent the first time; its settings are in
Settings → Plugins (`plugin-claude-usage`).

## Driving it with launchApiary

`launchApiary({ settings: { plugins: { 'claude-usage': true } } })`; click `status-consent-allow`;
proof: the bar shows the usage item (with no real sign-in it says to sign in).
`APIARY_FAKE_USAGE` (set in `process.env` before `launchApiary`) answers for a sign-in already
allowed: no consent prompt, and the item shows its numbers. `drives/features-1-89.verify.ts` uses it,
writes a limit record into a session under `h.projectsRoot`, and proves 80% turns to 100% on
Refresh; then the panel on click, the Tall preset and resize mode.

## Gotchas

- Real usage numbers need a real sign-in and the Keychain: unreachable here.
