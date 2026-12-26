# Panes, tabs and terminals

Opening a session puts it in a tab. Tabs move between pane layouts (halves, thirds and so on)
through a layout picker. A session gets a terminal (`terminal-session`, its `claude --resume`)
once it is resumed, and a shell (`terminal-shell`) on demand; main owns both, so they survive moves
between panes. The pane header is the title (editable: `session-title-edit`, `session-title-input`,
with the state of an MR it names): its tooltip (and `data-cwd` on `session-title`) holds the folder
path.

## Sub-features

- Tabs (`session-tab`) and the layout picker (`session-tab-layout` → `layout-picker` →
  `layout-zone-<preset>-<n>`, e.g. `layout-zone-halves-h-2`). `content` carries `data-preset`.
- The shell toggle (`shell-toggle`) and the shell itself (`terminal-shell`).
- The Chat | Terminal toggle in the tab bar (`view-toggle`, absent while the session's agent is switched off with no
  terminal running): `view-transcript` always; the second
  segment is `resume-button` while the session has no terminal (it starts one; disabled with
  `data-cwd-exists="false"` when the folder is gone) and `view-terminal` with `session-live-dot`
  once it has one. Only one of the two is in the page at a time. Pressing either puts the keyboard in the
  terminal with no click on it (`features-2-1-chats`); the terminal coming forward by itself does not.
- Folding a stacked pane: `pane-collapse` at the start of its tab bar (`aria-expanded`); the folded
  column has `data-folded="true"`, with `data-pane-activity` on the `session-column` and `data-glow`
  on its `session-card`, holding a turning `.border-glow-beam`, while a tab inside runs or waits, not
  while only a background command is left (a pane collapsed sideways to a rail,
  `pane-rail`, gets them too). Only panes with a vertical neighbour have the fold control.
- Tabs share the strip: each stops at 220px and shrinks to six letters of title (ellipsized, the
  whole title in the label's `title`) before the strip scrolls. Then the arrows show
  (`session-tab-scroll-left` / `-right`, the strip's `data-more-left` / `data-more-right`), and with
  two or more tabs the all-tabs menu (`session-tab-list` → `tab-list-menu`, a `tab-list-filter`
  above eight tabs). A tab's right-click menu (`tab-menu`, `TabContextMenu.tsx`): Rename…
  (`context-menu-rename`, opens `session-title-input` in the header), Fork session, Reload session,
  Account (several accounts only), Schedule a message…, Move into New Window, Arrange…, Pin to /
  Unpin from sidebar (`context-menu-pin`), Close; a middle click closes it.
- A long title is one block of at most two lines (`.session-title-text`), its rename button in reach;
  the `session-title` tooltip holds the whole title and the folder.
- A working tab: `data-activity` on `session-tab`, with `.session-tab-ring` while it runs, or a
  `.status-dot` when it waits or (`background`, a still mark) Claude is done and only a command it
  started still runs. The all-tabs menu shows the same.
- The front tab is joined to its page (its colour is `--tab-front`, its foot meets the bar's), and is
  scrolled back into view when its strip narrows.
- A terminal that stopped drawing while its window was behind another is checked again when the window
  comes back (`terminalWatchdog.ts`; `tests/component/terminalStuck.test.tsx`, no drive).
- The shell bar is the card's footer (`.shell-card` inside `session-card`); copy-branch
  (`toolbar-copy`) sits right after the branch name.
- `!N` and `#N` in the session title (`session-title`) are `a.ref-link`s (`session-title-link`, one
  per MR or issue) to the merge request and issue on the repository's GitLab (or GitHub) page, an
  MR keeping its state (`!1776 (merged)`);
  a click opens it through main (`openTerminalLink`) and starts no rename. Plain where the repo has
  no web page: drive with `gitlabRemote`, `glabPath` and `sessionTitle`, and stub
  `shell.openExternal` in main so no browser opens (`features-1-91`). Resting the pointer on one
  opens its hover card ([references.md](references.md)).
- A session its agent has open outside Apiary (another terminal, VS Code), or by hand in a shell tab,
  is never opened a second time unasked: `resume-button`, or sending a chat message, shows
  `conflict-dialog` ("This session is already running", its pid) with `conflict-cancel`,
  `conflict-open` (Open anyway, in a terminal) and `conflict-fork` (agents that can fork). After a
  send, the draft stays in the box and an error notification says the message was not sent; it stays
  up after the choice. Claude: found from `<config root>/sessions/<pid>.json` checked against `ps`, or
  `--resume <id>` in its arguments (`src/main/claude/live/liveSessionDetector.ts`). Antigravity: from
  `agy --conversation <id>`, with the same dialog but no `conflict-fork`.
- With a chat busy, Terminal waits for it: `resume-handoff` under the title, with
  `resume-handoff-now` and `resume-handoff-cancel`.
- Several shells per session: `terminal-add`, the list `terminal-list-toggle` with a
  `terminal-tab-row` each (`terminal-tab-rename`, `terminal-tab-delete`); a hidden shell's id is
  `terminal-shell-<tabKey>-<id>`. A terminal's right-click menu is `terminal-menu` (Copy, Paste, Select all, Clear).
- Suspend asks first, then shows `terminal-suspended` with `terminal-resume`.
- Closing a window with two tabs or more by its X or Cmd+W asks first: `window-close-dialog` ("Close
  this window and its N tabs?"), `window-close-cancel` (focused first), `window-close-confirm` and
  `window-close-dont-ask`. Settings → General's `setting-confirm-close-window` turns it off. Quitting
  never asks, nor does a remote window (`src/main/windows/closeConfirm.ts`).
- File → Reopen Closed Window lists the last 10 windows closed while others stayed open, by their
  tabs and the time they closed, and reopens one with its tabs and columns; the list survives a
  restart (`src/main/app/closedWindowsMenu.ts`). A native menu: reach it in main through
  `Menu.getApplicationMenu()`, or the custom title bar with `windowChrome: 'custom'`.
- The rail's own controls: `pane-rail-collapse`, `pane-rail-expand`, `pane-rail-tab`, `pane-rail-more`.
- With a second agent on ([providers.md](providers.md)): a badge on the tab (its `aria-label` starts with the
  agent) and in the header; `context-menu-switch-<agent>` ("Continue in <agent>…") in the tab menu, or with three
  other agents on, "Continue in" (`context-menu-switch`) that opens on them;
  `session-link-back` / `session-link-forward` in the header of a session continued from or in another.
- An Antigravity terminal runs `agy --conversation <id>`; it has no Fork, no Account submenu and no Ctrl+Z
  warning.
- A tab whose agent is switched off has "Switch on <agent>…" (`context-menu-switch-on-agent`) in its menu, and no
  Fork, Reload, Account or Schedule.
- A new terminal that never had a session does not come back after a restart.

## How to get to it (user POV)

Click a session in the sidebar; hover a tab's layout button to pick a pane.

## Driving it with launchApiary

```ts
await sidebarSession(h.page, 'Fix CSV export bug').click()
await h.page.getByTestId('shell-toggle').click()
await h.page.getByTestId('terminal-shell').click()
await h.page.keyboard.type('echo HELLO_$((6*7))\n')       // arithmetic, so the echo of the
await expect(h.page.getByTestId('terminal-shell')).toContainText('HELLO_42') // typed line can't match
```

The picker opens on hover (and on a click of `session-tab-layout`), which can miss while the layout
settles; retry it the way `openPickerOn` in `paneLayouts.spec.ts` does
(`expect(async () => { hover; visible }).toPass()`).

The close confirm: open two tabs, then
`h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close() })`; expect
`window-close-dialog`, click `window-close-cancel`, and the window count stays 1
(`drives/features-1-113.verify.ts`, which also reads the terminal menu's items).

Proof: `content`'s `data-preset`, which pane holds which tab, and text still in the shell after a
move (the pty belongs to main, so output must survive a remount).

Open elsewhere: spawn a process of the drive's own whose argv[0] ends in `claude`
(`bash -c 'exec -a <dir>/claude sleep 120'`), write `<h.home>/sessions/<its pid>.json` with
`{ pid, sessionId, entrypoint: 'cli', status: 'idle', startedAt }`, then send a message
(`drives/features-1-121.verify.ts`). Kill that process by its own handle afterwards.

An Antigravity one the same way: argv[0] `<dir>/agy` with `--conversation <id>`, the id from
`session_id` in `<h.home>/apiary.db`; relaunch first, since a chat this app runs is nobody else's
(`drives/features-2-1-chats.verify.ts`).

## Gotchas

- After `resume-button`, wait for `view-terminal` before clicking `view-transcript`: main looks for
  the session elsewhere first, and its answer switches the tab to the terminal, over your click.
- Each pane is a `session-column`; the shell panel's height is `bottom-resizer`. After a tab moves,
  `shell-toggle` may need clicking again to show its shell.

- Resume runs the stand-in `claude` (it switches to the alternate screen, then runs a login shell)
  unless `claudeBin` says otherwise.
- Extra sessions for a drive (`extraSessions`) each need their own `sessionId` and a `firstPrompt`,
  or the import shows none of them; `drives/features-1-89.verify.ts` opens three long-titled ones.
- `h.close()` (helpers' close) presses `window-close-confirm` itself when a window has two tabs.
- Typing into a terminal needs a click on it first to focus xterm; a left click anywhere on the
  `terminal-*` host does it, the strip around xterm's rows included (`TerminalView.tsx` `handleMouseDown`).
