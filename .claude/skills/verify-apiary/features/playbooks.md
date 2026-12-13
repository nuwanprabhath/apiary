# Playbooks

Saved ways of working (a name, a "when", text with `{{fill-ins}}`, a mode) that sessions in a GitLab
project follow. Main hands them to every `claude` it starts in such a project (`--mcp-config`,
`--append-system-prompt`); claude calls the `following` tool, which asks for the fill-ins and records
the follow. Source: `src/main/playbooks/` (its `CLAUDE.md`), `src/shared/playbooks/`,
`src/renderer/features/settings/sections/Playbook*.tsx`, `src/renderer/features/transcript/PlaybooksChip.tsx`,
`src/renderer/features/chat/FollowingRow.tsx`. Stored in userData `playbooks.json` (version 2).

## Sub-features

- Settings → Playbooks (`settings-nav-playbooks`, `playbooks-section`): `playbooks-empty` and
  `playbook-new` with none; a card per playbook with its switch `playbook-enabled-<id>` (saves at
  once), `playbook-edit-<id>`, `playbook-duplicate-<id>` ("<name> copy"), `playbook-delete-<id>`
  (`playbook-delete-dialog`, `playbook-delete-confirm` / `-cancel`) and `playbook-follows-<id>`
  ("Not followed yet", or the sessions behind `playbook-follows-open-<id>`).
- The editor (`playbook-editor`): `playbook-name`, `playbook-when`, `playbook-mode-follow` /
  `playbook-mode-ask`, `playbook-text` (each `{{x}}` becomes a `playbook-fill-in-<x>` chip),
  `playbook-copy-from` on a new playbook when others exist, `playbook-save`, `playbook-cancel`, `playbook-errors`.
  An open editor is an open edit: Settings' own Save saves it and Cancel asks first
  ([settings.md](settings.md)).
- Projects: a playbook's own (`playbook-projects-choose`, `-input`, `-add`, `playbook-project-chip-<path>`)
  or the default projects at the top of the section (`playbook-defaults-input`, `-add`,
  `playbook-default-chip-<path>`, saved at once). A card with none of its own shows
  `playbook-uses-defaults-<id>`, or `playbook-no-project-<id>` when there are no defaults either.
- Reorder: the grip `playbook-move-<id>` (two or more playbooks) dragged onto another card, or
  Alt+ArrowUp/Down on the focused card.
- The Playbooks button beside the model button (`playbooks-chip`, "Playbooks N") on a session whose
  folder's `origin` is a GitLab project with an enabled playbook. Its menu `playbooks-menu`:
  `playbooks-menu-row` per playbook (a pencil `playbooks-edit-<id>` opens it in Settings),
  `playbooks-refresh`, `playbooks-pause` (this session, in memory), `playbooks-start` (a submenu that
  sends `Follow the playbook "<name>": call following.`). A claude started before the playbook applied
  shows "Playbooks apply after a restart" (`data-stale`) and `playbooks-restart-note`.
- The Following row in the chat (`following-row`, `data-outcome` pending / accepted / declined /
  unasked / paused / missing): "Following X" with up to three fill-in values, `following-show-text`,
  and `following-send-new` when the playbook was edited since.

## How to get to it (user POV)

Settings → Playbooks to write one; then open a session in a GitLab repository and use the Playbooks
button beside the model button. The Following row appears where claude started following one.

## Driving it with launchApiary

```ts
const h = await launchApiary({
  gitlabRemote: true, // repo-c's origin becomes a gitlab.com project; "Repo root session" and "Worktree session" qualify
  userDataFiles: { 'playbooks.json': JSON.stringify({ version: 2, playbooks: [{
    id: '<a UUID>', name: 'Ship it', when: 'before a merge request', text: 'Run e2e on {{runner}}', mode: 'ask',
    projects: ['ternandsparrow/paratoo-fdcp'], enabled: true, fillIns: {}, updatedAt: '2026-01-01T00:00:00.000Z',
  }], defaultProjects: [], follows: {} }) },
})
// open "Repo root session"; expect playbooks-chip "Playbooks 1"; its menu; the pencil opens settings-dialog
// on playbook-editor; add a second playbook, Alt+ArrowUp on its card, read the order back from playbooks.json
```

A Following row without a real claude: an `extraSessions` entry in `-repo-c` whose `extraLines` hold an
assistant `tool_use` named `mcp__apiary-playbooks__following` and its `tool_result`, starting
`[apiary-playbook {"id":"<UUID>","name":"Ship it","updated":"<earlier than updatedAt>","outcome":"accepted","values":{"runner":"linux"}}]`.

Proof: the chip's count, the card order, and `playbooks.json` in `app.getPath('userData')` (order,
`defaultProjects`); `following-row[data-outcome]` and `following-send-new` on the seeded session.

## Gotchas

- Only a GitLab `origin` qualifies; the fixture's work-a and work-b have no remote, so no button.
- A playbook id must be a UUID (`isPlaybookId`), or delete is refused.
- The fill-in form is an MCP elicitation from the real `claude`: the stand-in cannot draw it
  (`claudeBin: null` and the maintainer's go-ahead, since that spends tokens).
- No privacy consent holds playbooks back.
