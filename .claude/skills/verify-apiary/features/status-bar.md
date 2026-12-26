# Status bar and Claude usage

The bar along the bottom of the window (`status-bar`), left to right: window buttons, the activity
indicator, the residents' badges, and at the right end the plugins' items (`status-item-<plugin>-<id>`):
the Claude usage item (5-hour and weekly limits) and `status-item-remote-clients-connected` ("N remote"
while remote windows are connected; `remote-clients` is the Settings row, not the bar item), and, while
another agent is on, its own (`status-item-<id>-usage-usage`: `antigravity`, `codex`, `opencode`).

## Sub-features

- Privacy mode (on in a fresh profile) holds the meter: the item reads "Claude usage: allow in Settings" and opens
  Settings → Privacy, where `privacy-allow-claudeUsage` starts it. No `claude` runs before that (ADR-0030).
- The usage item is `status-item-claude-usage-usage` (`usage:<id>` per added account; with two or more
  accounts only the focused session's account shows, or the default account's when none is focused), with `status-item-claude-usage-refresh` beside it. Hover shows
  the tooltip (`status-hover`); a click opens the dashboard (`status-panel`, with
  `status-panel-refresh` and `status-panel-settings`).
- When Claude Code writes "You've hit your 5-hour limit · resets …" (or its session or weekly
  limit) into a transcript after the last
  fetch, that window shows 100% until its reset, and the hover says so. A failed
  `claude -p "/usage"` run marks the item stale (a history icon); before any success it reads "Claude: unavailable".
- Size: right-click the bar for Compact / Comfortable / Tall (22 / 34 / 52 px, `context-menu-tall`),
  Reset size (only when the bar is not at Compact's 22 px), and "Resize by dragging", which shows the handle (`status-bar-resize`, with
  `status-bar-resize-tag`); a double-click on it resets. With two or more residents the menu also has
  "Reorder residents" (`context-menu-reorder-residents`, [residents.md](residents.md)).
- With a resident in it, the bar keeps its pill's room all the time, so it does not change height
  while a resident works (`.status-bar:has(.resident-badge)`); `features-1-104` measures it before,
  during and after the Regent's answers.

- With two windows or more, each `window-button` has `data-activity` and a `.status-dot` while a tab in
  that window runs or waits (not for a background command).
- With the meters of three agents or more, the focused session's agent leads (or the default agent), one with a
  warning stays in sight, and the rest are behind `status-more-usage` ("2 more"), which opens `more-usage-menu`.
- Another agent's item reads "<limit> N% (reset time)" ("Weekly 0% (wed 7:28 pm)"; its model group is in the hover and
  the dashboard), or for Antigravity "Antigravity: unavailable", from `agy usage`. With two providers' meters each carries a `.provider-badge`; under 700 px they read "N%".

## How to get to it (user POV)

The bar shows whenever it has something to show (an item, a pet, activity, a resident, a second
window). Claude usage is on by default, held until allowed in privacy mode; its settings are in
Settings → Claude (`plugin-claude-usage`).

## Driving it with launchApiary

`launchApiary({ settings: { plugins: { 'claude-usage': true } } })`; proof:
the bar shows the held usage item, and a click opens Settings → Privacy.
`APIARY_FAKE_USAGE` (set in `process.env` before `launchApiary`) stands in for Claude Code's
report: nothing is held or started, and the item shows its numbers. `drives/features-1-89.verify.ts` uses it,
writes a limit record into a session under `h.projectsRoot`, and proves 80% turns to 100% on
Refresh; then the panel on click, the Tall preset and resize mode.

## Gotchas

- Real usage numbers need a real signed-in Claude Code: unreachable here.
