# Environment variables and on-disk state

All `APIARY_*` test/launch hooks are parsed once, in `src/main/app/env.ts`'s `parseRuntimeEnv`, and
read through `readTestEnv`, which returns `undefined` for every one of them in a packaged build
(`app.isPackaged`) — they exist so the E2E suite can point the app at fixture data, a fake updater,
or a stand-in binary, and none of them must be usable to redirect a real install.

**The test-build marker.** One packaged build does read them: one whose own `package.json` carries
`"apiaryTestBuild": true` (`isTestBuild`, read once at startup through `app.getAppPath()`). Only
`npm run test:update-deb` builds one (`-c.extraMetadata.apiaryTestBuild=true`), because it installs a
real .deb with apt and needs `APIARY_FAKE_UPDATE` and `APIARY_FAKE_UPDATE_FILE` there. Releases never
carry it: `tests/unit/architecture/noTestBuildMarker.test.ts` fails if `package.json`,
`config/build/electron-builder.yml` or a workflow sets it, and `.github/workflows/release.yml` greps each built
.deb's and macOS zip's `app.asar` for it before upload.

| Variable | Set by | Effect |
| --- | --- | --- |
| `APIARY_CONFIG_ROOT` | test harness | overrides the Claude config root (`resolveConfigRoot()`) |
| `APIARY_DB_PATH` | test harness | overrides `userData/apiary.db` |
| `APIARY_FAKE_LIVE` | test harness | reports a session id as "live" with no real Claude process |
| `APIARY_CODE_PATH` | test harness | substitutes a fake `code` binary (empty = "not found") |
| `APIARY_GLAB_PATH` | test harness | points the GitLab plugin's `glab` calls at a stand-in binary |
| `APIARY_PICK_FOLDER` | test harness | answers the native folder picker (a group's "+") with this path instead of opening the dialog |
| `APIARY_PET_EXPORT_PATH` | test harness | answers the pet export save dialog with this path |
| `APIARY_PET_IMPORT_PATH` | test harness | answers the pet import open dialog with this path |
| `APIARY_WINDOW_CHROME` | test harness | forces a window's title bar: `custom` (Windows/Linux themed bar and menus), `mac` or `system` |
| `APIARY_PREVIEW_PROVIDERS` | test harness | `1` lets a test put its own provider adapter in the app (`tests/fixtures/testAdapters.ts`). Ignored when packaged |
| `APIARY_NO_PATH_PROVIDERS` | test harness | `1` makes a provider with no program path set "not found" instead of searching `PATH`, so no test reaches a real CLI. Ignored when packaged |
| `APIARY_PROACTIVE_TICK_MS` | test harness | how often the pipeline watcher loops and how long the engine batches signals before waking Regent, in ms (default 30000 for each). Unset when packaged |
| `APIARY_CLOSE_GRACE_MS` | test harness | how long a window closed while others stay open keeps its layout, in ms (default a minute; 3 s on a Mac) |
| `APIARY_SSH_CONFIG` | test harness | A file passed to ssh as `-F` for every remote connection (`src/main/remote/sshCommand.ts`): the Docker SSH test bed's host aliases and keys. Unset when packaged. Host-key checking stays strict |
| `APIARY_OS_SCHEDULER` | test harness | `on` or `off`: whether a scheduled message also gets an OS job to send it while Apiary is closed (`main/app/scheduleContainer.ts`). Unset: on, except under `APIARY_HEADLESS=1`, so a test run leaves no job on the machine. Unset when packaged |
| `APIARY_SLACK_API` | test harness | The base URL of Slack's Web API (`main/app/slackContainer.ts`), default `https://slack.com/api`. Unset when packaged |
| `APIARY_SCHEDULE_MODEL` | test harness | The model a scheduled message's OS job and headless chat use (the Haiku acceptance test); production uses the session's own. Unset when packaged |
| `APIARY_TAILSCALE_PATH` | test harness | The `tailscale` CLI for the remote host list (`src/main/remote/hostDirectory.ts`); empty means none, which every e2e launch sets so a test never starts the real Tailscale (under the fake `HOME` the macOS app's binary hangs with a Dock icon). Unset when packaged |
| `APIARY_RENDERER_SEAMS` | test harness | JSON for the renderer's test seams (`src/renderer/state/testSeams.ts`): `petBrainOptions`, `petsFlat`. Reaches each window as `?seams=`; unset when packaged, so the renderer has no test hook a page script could reach |
| `APIARY_DEFAULT_THEME=original` | test harness | starts a fresh profile on the pre-Liquid-Glass theme |
| `APIARY_FAKE_USAGE` | screenshot script | JSON in the shape of the `rate_limits` in Claude Code's usage report (`{"limits":[{"kind":"session","percent":42,"resets_at":"…"},{"kind":"weekly_all",…}]}`): the Claude usage plugin shows it and starts nothing (`statusBar/claudeUsage/standIn.ts`) |
| `APIARY_FAKE_UPDATE`, `APIARY_FAKE_UPDATE_MODE` | test harness | drives the update banner with no network (`update/fakeBackend.ts`); the mode picks the platform and packaging shape it pretends to be; `installed` (a Linux .deb) also reports the fake version as already installed on disk (`update/installedVersion.ts`), so the banner says "is installed. Restart to use it." |
| `APIARY_FAKE_UPDATE_FILE` | test harness | a real installer the fake update "downloads" (copied into the downloads folder and verified by its sha512), so Install and restart installs it for real (`update/fakeBackend.ts`) |
| `APIARY_HEADLESS` | test harness | keeps every window off-screen |
| `APIARY_FAKE_GLAB_STATE_FILE`, `APIARY_FAKE_GLAB_EMPTY`, `APIARY_FAKE_GLAB_FAIL`, `APIARY_FAKE_GLAB_MERGED` | e2e harness, read by `tests/fixtures/bin/fake-glab*.sh` (not by the app) | shape the stand-in `glab`: an empty merge-request list, a failing call, a merged request; `glab api` answers with the state held in the state file |
| *(chat)* no `APIARY_*` variable | e2e harness | Chat mode is driven through `providers.claude.binary` in the profile's `settings.json` pointing at `tests/fixtures/fake-claude-chat.mjs` (`launchApiary({ claudeBin, settings: { transcriptChat: true } })`). The stand-in speaks the stream-json protocol; it writes a `/clear` session's file under `APIARY_CONFIG_ROOT` (or `CLAUDE_CONFIG_DIR`). A message containing "permission", "slow" or "background" makes it ask for a tool, stream long enough to interrupt, or finish a background task |
| `APIARY_FAKE_CODE_LOG` | e2e harness, read by `tests/fixtures/bin/fake-code.sh` (not by the app) | file the stand-in `code` appends its arguments to, so a spec can assert what Open in VS Code launched |
| `APIARY_E2E_EXECUTABLE` | `tests/packaged/` | makes the e2e harness (`launchApiary`) launch a packaged binary instead of `out/`, and isolate its `HOME` and `CLAUDE_CONFIG_DIR` |
| `APIARY_COVERAGE_MARGIN` | `.husky/pre-push`, read by `config/vitest/unit.config.ts` (not by the app) | raises every coverage threshold by this much; the pre-push run sets 0.25 because Linux CI reads about 0.12 lower than a Mac |
| `APIARY_CADENCE_DEFER` | the maintainer, for `.husky/pre-push` | lets a release tag through while quality skills are due (`scripts/quality-cadence.mjs`); its value is the reason, printed in the push |
| `APIARY_HEADLESS_AGENT` | `scripts/agents/run-agent.sh` | marks a headless agent session, so the repo's SessionStart hook does not hand it the due quality skills |
| `APIARY_PACKAGED_APP` | `scripts/test-packaged.mjs` | path of the packaged app that `tests/packaged/packagedApp.spec.ts` drives; the spec skips when it is unset, so use `npm run test:packaged` |
| `ELECTRON_RENDERER_URL` | dev / test harness | points at the Vite dev server instead of `out/` |
| `APIARY_SAFE_THEME` / `--safe-theme` | user | resets to the built-in theme; **always honoured**, not gated by `isPackaged` — a recovery path, not a test hook |
| `CLAUDE_CONFIG_DIR` | user / Claude Code | overrides `~/.claude` (`resolveConfigRoot()`) |
| `CLAUDE_CODE_CHILD_SESSION` and friends | inherited from a parent Claude Code shell | stripped from spawned shells (`pty/childEnv.ts`) so a nested `claude` still writes its own JSONL |
| `APIARY_OPENCODE_CONFIG`, `APIARY_OPENCODE_SEEN` | set *by* Apiary for an OpenCode start | carry the permission rules past the login shell's profile, and what `OPENCODE_CONFIG_CONTENT` held before; nothing starts if they differ on arrival (`providers/opencode/command.ts`) |
| `OPENCODE_CONFIG_CONTENT` and the variables that say where OpenCode's configuration is | user / OpenCode | read from the login shell (`providers/opencode/configVariables.ts`); a start sets `OPENCODE_CONFIG_CONTENT` with the mode's rules ([providers](architecture/providers.md#the-rules-an-opencode-start-carries)) |
| `APIARY_ZDOTDIR` | set *by* Apiary inside the zsh minimal-prompt shim | a local shell variable that holds Apiary's `ZDOTDIR` while the user's own rc file runs; not a setting |
| `APIARY_USER_ZDOTDIR` | set *by* Apiary, for the zsh minimal-prompt shim | not a user-facing var — see [`src/main/pty/CLAUDE.md`](../src/main/pty/CLAUDE.md) |
| `APPIMAGE` | the AppImage runtime | path of the running image, read by the updater to reinstall itself |
| `APIARY_HEADED` | test harness (not the app) | runs e2e with visible windows |
| `APIARY_LIVE_CLAUDE` | test harness (not the app) | opts into `tests/e2e/live/` (spends tokens) |
| `APIARY_BENCH`, `APIARY_BENCH_GPU`, `APIARY_BENCH_OUT`, `APIARY_BENCH_RUNS`, `APIARY_BENCH_THEMES` | test harness (not the app) | theme performance bench options |
| `VERBOSE` | dev tooling | echoes pty output while recording activity fixtures |

**On-disk state**, all under Electron's `userData` directory unless overridden above:

| File | Owner |
| --- | --- |
| `apiary.db` (+ `-wal`/`-shm`) | `main/store/` — the session store. `session_native` maps an agent's own conversation id to Apiary's session id, only where the two differ |
| `search.db` (+ `-wal`/`-shm`) | `main/search/` — the FTS5 index (derived, rebuildable) |
| `knowledge.db` (+ `-wal`/`-shm`) | `main/knowledge/` — topic digests; costly to make, so not rebuilt with the search index |
| `settings.json` | `main/settings.ts`. Privacy: `gdprStrictMode` (default true), `privacyConsents` (per feature: when and `user`/`migrated`) and `dataRetentionDays` (default 30, 1 to 3650), all machine settings. The retention sweeper (`main/privacy/retentionSweeper.ts`) enforces the days 60 s after start and every 24 h, in or out of privacy mode |
| `session-layout.json` | `main/windows/sessionLayoutStore.ts` — every open window's panes, tabs and bounds, and `closed`: the last 10 windows closed while others stayed open, for File → Reopen Closed Window |
| `themes.json` | `main/theme/` (`ThemeStore`) |
| `pets.json` | `main/pets/` (`PetStore`) — whether pets are on, every installed pet, where it stands and the number of the window it is out in (`window`; absent before 1.41, read as unassigned) |
| `library-state.json` | `main/library/libraryStateService.ts` — the sessions library's arrangement (pins, groups, folder order, Recent dismissals) and reading preferences (each chat's settings, hide tool calls), mirrored to remote windows; see [library-state](architecture/library-state.md) |
| `remote-hosts.json` | `main/remote/hostDirectory.ts` — the hosts typed into Open Remote Session, beside those read from the ssh config and Tailscale; `hidden` lists ssh-config and Tailscale hosts the person removed from the list (those sources are never edited; connecting to the host again un-hides it) |
| `remote-pairing.json` | `main/remote/pairingStore.ts` — the work machine's pairing code, made on first use and kept until the user asks for a new one; never logged |
| `remote-pairing-codes.json` | `main/remote/savedPairingCodes.ts` — on the home machine, the pairing code that worked for each work machine, encrypted with the OS keychain; nothing is saved where encryption is unavailable |
| `accounts.json` | `main/accounts/accountService.ts` — the added Claude accounts (id, label), the main account's name if renamed, the default one, and each account's sign-in token sealed by the system keychain with the time it was given (`signInTokens.ts`); emails are read from each account's `.claude.json`, never stored |
| `accounts/<id>/` | `main/accounts/accountFolder.ts` — an added account's `CLAUDE_CONFIG_DIR`: its own login, `.claude.json` and `sessions/`, with symlinks back to the main config root for transcripts, history, settings and extensions ([ADR-0020](adr/0020-per-session-accounts-are-linked-config-folders.md)) |
| `residents/<id>/` | `main/residents/residentSpace.ts` — a resident agent's space (mode 0700, the cwd of its `claude`): `history.json` (its visible chat, the last 500 messages), `state.json` (the claude session id for `--resume`), `notes.json` (its `note_*` tool), `waiting-notes.json` (Regent's: mode 0600, notes not yet taken in, at most 100, for 24 h), `mcp.json` (mode 0600: the MCP server's URL and the resident's token) |
| `prompt-shim/zsh` | `main/pty/promptPath.ts` (written at startup) |
| `bin/apiary-browser` | `main/pty/linkHelper.ts` (written at startup; every pty's `$BROWSER`) |
| `playbooks.json` | `main/playbooks/playbookStore.ts` (mode 0600) — the playbooks (name, when, text, mode, projects, on/off, the last value of each fill-in, last save) and the last 200 sessions that followed each |
| `playbooks/sessions/` | `main/playbooks/playbookLaunch.ts` — each running session's playbooks MCP config (mode 0600, holds its token), deleted when that process exits and emptied at startup |
| `escalations.json` | `main/escalations/escalationStore.ts` (mode 0600) — what worker sessions escalated to Regent (`escalate_to_regent`): kind, urgency, summary, detail, options, deadline, blocked, status and Regent's answer; the newest 200, answered ones dropped after 30 days |
| `regent-sessions.json` | `main/desk/regentRecordStore.ts` (mode 0600) — the sessions Regent watches with no Slack task and the answers it asked not to hear (the newest 100, dropped after 30 days without news), and what became of each message it sent to a session: the session, when, how, the first 200 characters (the newest 200, 30 days) |
| `scheduled-messages.json` | `main/schedule/scheduleStore.ts` (mode 0600) — scheduled messages waiting to be sent (id, session, text, time, account, missed) and the notices of ones sent unseen |
| `bin/apiary-scheduled` | `main/schedule/scheduledJobs.ts` (written at startup) — the POSIX sh script a scheduled message's OS job (launchd, a systemd user timer or `at`) runs with the schedule id |
| `scheduled/<id>.vars`, `.running`, `.log`, `.done` | `main/schedule/scheduledJobs.ts` — per schedule: what the script sends (written by Apiary, mode 0600, single-quoted shell variables), and what it records while and after it sends |
| `apiary.pid` | `main/schedule/scheduledJobs.ts` — this run's pid, written at start and removed at quit; the script sends nothing while it names a live Apiary |
| `slack.json` | `main/slack/slackStore.ts` — the Slack connection: on or off, the bot token (encrypted with the OS keychain, never plaintext), the channel, the owner's member id, the poll cursors and the tasks; a waiting message's text is encrypted too |
| `proactive.json` | `main/proactive/proactiveStore.ts` — proactive Regent's offers, compacted offer evidence, goals, check-backs, activity and the sealed agents' token (mode 0600) |
| `interrupted-work.json` | `main/continuity/continuityFiles.ts` (written by `continuityService.ts` every 10 s when it changed, every 5 minutes when it did not, and at quit) — the sessions mid-work, waiting on the person or holding scheduled jobs: session or resident id, kind, whether a turn ran, the background tasks (kind, description, command), the question and the scheduled jobs (id, schedule, the prompt's first 160 characters); read once at the next start to carry them on after an update |
| `restart-reason.json` | `main/continuity/continuityFiles.ts` — `{ reason: 'update', from, to, at }`, written before an update restarts Apiary (also by `apiary --update`); read and cleared at the next start |
| `update-result.json` | `main/update/platformInstaller.ts` — what the macOS install helper says of the last install (version, ok, message, the .dmg); read and deleted at the next start |
| `downloaded-installers.json` | `main/update/downloadedInstallers.ts` — Linux: the path, inode, size and time of each .deb Apiary downloaded, the proof that an old one is its own to delete |
| `proactive-actions.json` | `main/proactive/proactiveStore.ts` — the action log: what happened, when and to which item, with no text (mode 0600) |
| `investigation-guard/` | `main/app/proactiveContainer.ts` — `claude-settings.json` (the PreToolUse shell guard) and `turn.json` (origin `user`, so the guard always applies), rewritten before each investigation session launches (mode 0600) |
| `slack-files/<thread>/` | `main/slack/slackFiles.ts` — files attached to the owner's Slack messages (mode 0600, at most 50 MB each), removed a week after a thread's last file and by Settings → Privacy's purge of Slack messages |
| `pasted-images/` | `main/` `ImageStore` (chat image attachments) |
| `claude-usage/` | `main/statusBar/claudeUsage/usageCommand.ts` — an empty folder the usage meter runs `claude -p "/usage"` in, so no project's settings are read; it holds nothing |
| `journals/<provider>/<folder>/` | `main/providers/journal/journal.ts` — Apiary's own copy of each non-Claude conversation, one `<session id>.jsonl` (mode 0600): your messages, the replies, thinking and tool calls with their results. No provider reads it; trimming one leaves its title and folder |
| `logs/` | `main/log/` — only exists once Diagnostics is switched on. In privacy mode it keeps content keys out, cuts values at 200 characters and holds at most 7 days |
| the salt file in `logs/` (`.salt`) | `main/log/logger.ts` — mode 0600, the salt of the host pseudonyms in a strict-mode log; removed when the logs are cleared |
| `heap-snapshots/` | `main/exec/heapSnapshots.ts`: the last heap snapshots of main and its worker threads, saved from Settings → Diagnostics (folder 0700). Each save replaces them; they hold whatever was in memory, conversation text included, and "Delete my data" removes them with the logs |
| `<file>.v<N>.bak` | `main/fs/jsonStore.ts` — a copy of a settings, layout, theme or pets file written by a newer Apiary, made once before an older build first rewrites it |

This is the method behind ["Measure before fixing"](debugging.md): read the actual state
(`apiary.db`, `search.db`) rather than guessing from the code.
