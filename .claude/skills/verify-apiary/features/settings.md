# Settings

A dialog with a section nav (`settings-nav-<section>`, in order: `sessions`, `playbooks`, `search`, `terminal`,
`plugins`, `providers` (All agents), `provider-<id>` for each agent, `themes`, `sidebar`, `pets`, `residents`, `slack`,
`general`, `privacy`, `updates`, `diagnostics`; accounts are on Claude's page;
the ids are built at runtime, so grep finds `settings-nav-${id}`). Most sections save with
`settings-save`; themes (and their working-animation rows), pets, accounts, residents, Slack and privacy
apply at once (Slack's fields on Enter or blur; a typed field not yet sent is an open edit, which
Save sends), and so do General's "Ask before closing a window with more than one tab" and "Start
Apiary when I log in". In a remote window, playbooks, residents and Slack edit the
work machine's, themes and pets are this screen's, and a machine switch (`settings-machine-switch`)
says which.

## Sub-features

- Auto-import, in the Sessions section (`settings-nav-sessions`; `setting-auto-import-all`, `setting-auto-import-interval-enabled`,
  `setting-interval-preset-15`).
- Search (`setting-search-chat-content`, `search-index-status`, `search-rebuild`).
- Themes, pets, accounts, residents, Slack, Privacy, [updates](updates.md) and
  [diagnostics](diagnostics.md) have their own feature files; plugins has none (its plugins are in
  [status-bar.md](status-bar.md)).
- General also holds remote access (`setting-remote-access`, `setting-remote-pairing`, see
  [remote.md](remote.md)), the proofing language, the system title bar and XWayland on Linux.
- All agents and each agent's page (chat mode, "Hide tool calls", accounts) are in [providers.md](providers.md).
- General's "Ask before closing a window with more than one tab" (`setting-confirm-close-window`,
  `confirmCloseWindowWithTabs`, on by default; the dialog itself is in
  [panes-and-terminal.md](panes-and-terminal.md)) and "Start Apiary when I log in"
  (`setting-open-at-login`, `openAtLogin`; a macOS login item, or `~/.config/autostart/apiary.desktop`
  on Linux, `src/main/app/loginItem.ts`). Both save at once and are hidden while viewing a work
  machine's settings. In a dev or e2e run the login box is disabled ("Only in an installed Apiary.")
  and `applyLoginItem` does nothing unpackaged, so no drive here can touch the OS; the real check is
  `tests/remote/autostart/run.sh` on a packaged `.deb`.
- All agents' "Auto continue after a usage limit" (`setting-auto-continue`, the checkbox itself) is the
  default for every chat; a chat's own choice wins ([transcript-chat.md](transcript-chat.md)).
- All agents' "Hide tool calls" (`setting-hide-tool-call-io`) saves to library state
  (`library-state.json`), never `settings.json`; in a remote window it edits the work machine's.
- Settings search (`settings-search`): matching settings listed under their section headings
  (`settings-results`, a count per section in `settings-nav-count-<section>`); Enter jumps to the
  first match's section and highlights it. A result whose setting has one simple control draws it at
  the end of its row, with the test id it has in its section (`setting-update-prerelease`), and it
  saves as it does there: with Save, or at once. The rest of the row (`settings-result-<id>`) goes to
  the setting. Whole areas (playbooks, residents, Slack, Privacy) have no control.
- All agents ([providers.md](providers.md)): the default agent applies at once, its other choices with Save; in a
  remote window it edits the work machine's. Plugins lists the GitLab merge request and remote connections; each
  usage meter is on its agent's page.
- With Claude not found, Themes, Pets, Residents and Slack show `helper-notice`, whose `helper-set-up` opens Claude's page.

## How to get to it (user POV)

The app menu's Settings item (Cmd+, on macOS).

## Driving it with launchApiary

The menu cannot be clicked by Playwright; send what the menu sends:

```ts
await h.app.evaluate(({ BrowserWindow }) => {
  BrowserWindow.getAllWindows()[0].webContents.send('apiary:open-settings-dialog')
})
await expect(h.page.getByTestId('settings-dialog')).toBeVisible()
await h.page.getByTestId('settings-nav-search').click()
await h.page.getByTestId('setting-search-chat-content').uncheck()
await h.page.getByTestId('settings-save').click()
```

Proof: the behaviour the setting changes (search falls back to titles), and `settings.json` in
`app.getPath('userData')` holding the new value (`schemaVersion` 5, `SETTINGS_VERSION` in `src/main/settings.ts`). For "Hide tool calls", the
proof is `hideToolCallIo` in `library-state.json`. `drives/features-1-113.verify.ts` unticks and
reticks `setting-confirm-close-window` (proof: `confirmCloseWindowWithTabs` in `settings.json`) and
reads the login box disabled.

## Gotchas

- A missing field over IPC means "unchanged" (CLAUDE.md hard rules), so check the file, not only
  the checkbox.
- `settings-cancel` (and Escape) closes without saving, unless a section holds an edit it saves on
  its own (a typed pet name, an account being added or renamed, a resident's name or options, a
  Slack field: `src/renderer/features/settings/openEdits.ts`). Then `settings-discard-dialog` asks:
  `settings-discard-keep` returns to that section, `settings-discard-confirm` drops the edits and
  closes. `settings-save` saves those open edits first; a refused one keeps the dialog open on its
  section with the error.
- `setting-interval-preset-15` renders only once `setting-auto-import-interval-enabled` is on.
