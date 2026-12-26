# Updates (the banner and Settings → Updates)

Apiary checks GitHub Releases, shows a banner when there is a newer version, and installs it when asked.
After an update restarts Apiary it can resume the sessions it cut off. Source: `src/main/update/` (its
`CLAUDE.md`), `src/main/continuity/`, `src/renderer/features/update/`,
`src/renderer/features/settings/sections/UpdatesSection.tsx`.

## Sub-features

- The banner, `update-banner` (`data-phase`): `update-install-restart` (Install and restart),
  `update-download`, `update-skip`, `update-notes` (copies the release link), `update-settings`,
  `update-dismiss`; `update-install`, `update-open-downloaded`, `update-copy-command`,
  `update-restart-installed`, `update-progress` and the sudo prompt `update-password` in later phases.
- Settings → Updates (`settings-nav-updates`): `update-version-row`, `update-check-now` with
  `update-check-result`, `setting-update-automatic` (and `setting-update-interval`,
  `setting-update-preset-<hours>`), `setting-update-auto-download`, `setting-update-prerelease`.
- Carry on after an update: `setting-update-resume-interrupted` (on by default: sessions mid-turn,
  with background tasks, scheduled jobs or a waiting question) and `setting-update-resume-after-crash`
  (off by default). Settings search finds the first by "resume" or "scheduled jobs".
- An installer Apiary downloaded and no longer needs is deleted (`installerCleanup.ts`).
- Scheduled jobs are carried on for Claude's sessions only. On a Mac an old installer's mounted image is ejected.

## How to get to it (user POV)

The banner appears by itself after a scheduled check, or at once from "Check for Updates" (the menu)
or Settings → Updates → Check now.

## Driving it with launchApiary

`launchApiary({ fakeUpdate: '9.9.9' })` (`updateMode` picks `assisted`, `auto`, `deb` or `installed`).
Press `update-check-now` first: no banner shows within the first 30 s on its own. Proof: the banner's
text, the two resume switches' state, and `updateResumeAfterCrash` in `settings.json` after ticking it
and Save (`drives/features-1-121.verify.ts`).

## Gotchas

- Do not press Download, Install or Open installer in a drive: they hand a file to the desktop.
- Installing, restarting and resuming the sessions need a packaged app or Docker (`npm run
  test:update`, `tests/unit/continuity/`, `tests/e2e/live/carryOnAfterUpdate.spec.ts`, real `claude`):
  unreachable from a plain drive.
