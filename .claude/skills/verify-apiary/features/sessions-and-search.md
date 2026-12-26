# Sessions sidebar and search

The left sidebar lists every agent's sessions grouped by project folder, with git worktrees nested
under their repo. The search box filters by title and, through the FTS5 index, by what was said.

## Sub-features

- Project groups, collapse (`project-toggle`), nested worktrees.
- With nothing imported, `sidebar-empty` lists the agents on this computer (`agent-here-<id>`, with
  `agent-here-settings-<id>`, "Set it up" or "Switch on…", for one that cannot start) and `sidebar-import`.
- Refresh (`sidebar-refresh`) rescans disk.
- Search by title or conversation content (`search-input`); no results shows `sidebar-no-matches`.
  A folder's path matches only where it holds the query as one run of characters (`pathMatches`,
  `src/shared/fuzzy.ts`); titles, folder names and branches still match loosely.
- A folder's "+" (`new-session-button`, shown on hover): a non-git folder's starts a session at
  once; a git folder's opens `new-in-folder-menu`: New Claude session here
  (`context-menu-new-session`), New worktree… (`context-menu-new-worktree`,
  `new-worktree-dialog`: `new-worktree-name`, `new-worktree-next`, `new-worktree-open-existing`, and
  `new-worktree-open-same` when the name is an existing worktree) and Open existing worktree…
  (`context-menu-open-worktree`). The existing list (`existing-worktree-search`,
  `existing-worktree-row` with the path as `title`, `existing-worktree-none`, `existing-worktree-back`)
  is read from git each time and leaves out worktrees the sidebar already shows; picking one lists it
  and starts Claude there (`src/renderer/features/git/`; `newWorktree.spec.ts`).
- Hide and show the sidebar (`sidebar-hide`, `sidebar-show`); hidden leaves a rail (`sidebar-rail`).
- Pinned (`pinned-section`), Recent, Active, folder groups and drag-to-reorder.
- A row's hover buttons include `split-session-button`; resting on it opens `layout-picker` ("Open
  “<title>” here"), which opens the session in the chosen pane.
- A row's right-click menu (`sidebar-menu`): Fork session, Schedule a message…, Arrange…, Pin or
  Unpin (`context-menu-pin` / `context-menu-unpin`), and Move up/down in Pinned for a pinned row.
- A row (and an Active row, a tab and the pane heading) shows the state of an MR its title or note
  names: `!1267 (merged)` in a status colour (`span.mr-ref[data-state]`, from `glab`; Refresh drops
  the cached states). `mrStatus.spec.ts` drives it with `tests/fixtures/bin/fake-glab-api.sh`.
- Where it is kept: pins, groups, folder order, the Pinned/Recent/group collapse and Recent
  dismissals are main's library state, `library-state.json` in userData (a remote window shows the
  work machine's). Folder collapse (`project-toggle`) and the sidebar width are this window's own.

- Pinning: the row menu's `context-menu-pin`/`-unpin` (ids built at runtime in
  `sidebarMenuItems.ts` and `ContextMenu.tsx`), the hover `pin-session-button`, the Pinned section
  (`pinned-section`, collapsed with `pinned-toggle`).
- The Active section (`active-section`, one `active-tab-row` per open session (the same session open
  in several panes or windows is one row, listing each window), its status dot from the
  tab's activity, a still `background` mark when only a background command runs); it collapses like Pinned and is not filtered by the search box (`activeSection.spec.ts`).
- With a second agent on ([providers.md](providers.md)): a `.provider-badge` on every session row, Active row
  and import row; every folder's "+" opens a menu (when the start menus offer more than one agent), its rows named by agent (`context-menu-new-session-claude`,
  `context-menu-new-session-antigravity`), a folder group's too (`new-in-group-menu`); the worktree dialog asks
  which agent to start (`.provider-choice`). An Antigravity session has no Fork and cannot be dragged to move.

## How to get to it (user POV)

It is the left column on launch. A new profile shows sessions only after they are imported.

## Driving it with launchApiary

```ts
const h = await launchApiary()
await importAll(h.page)                       // the import dialog, bypassed
await h.page.getByTestId('sidebar-refresh').click()
await expect(h.page.getByTestId('session-item')).toHaveCount(4)
await h.page.getByTestId('search-input').fill('empty')   // only in a first message, no title
await expect(h.page.getByTestId('session-item')).toHaveCount(1) // Pinned and Recent rows count too
await sidebarSession(h.page, 'Fix CSV export bug').click() // opens it in a tab
```

Pin from the menu: `sidebarSession(h.page, 'Add worktree switcher').click({ button: 'right' })`, then
`getByTestId('context-menu-pin')`. `drives/release-1-39.verify.ts` does it and reads the file.

Open existing worktree…: `git worktree add` a folder beside `h.repoRoot` from the drive (no
relaunch needed), hover the repo-c row, click its `new-session-button`, then
`context-menu-open-worktree`; `drives/features-1-104.verify.ts` does it. Proof: one
`existing-worktree-row`, and after the click `session-title`'s `data-cwd` is that folder.

Proof: the `session-item` count and text, a screenshot of the sidebar, and for an arrangement
change the field in `library-state.json` (`pinned` is newest first).

## Gotchas

- The fixture's four titles: "Fix CSV export bug", "Add worktree switcher", "Repo root session"
  and "Worktree session" (`tests/fixtures/standard.ts`).
- The first launch of 1.39 moves an older install's localStorage arrangement into main once
  (`seeded`); a remote window never seeds.
- A session written to disk after launch needs Refresh; a new worktree needs a relaunch (the
  startup scan resolves git topology).
