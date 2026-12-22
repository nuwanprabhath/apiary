# Diagnostics (the log and heap snapshots)

Settings → Diagnostics turns on a log of what Apiary did (never conversation text), says where it is,
and saves a heap snapshot when Apiary holds too much memory. Source: `src/main/log/` (its
`CLAUDE.md`), `src/renderer/features/settings/sections/DiagnosticsSection.tsx`.

## Sub-features

- `setting-diagnostics-enabled` (off by default, saved with `settings-save`); while on,
  `setting-log-retention-days` and `setting-log-max-size`.
- `diagnostics-privacy` (what goes in the log); `diagnostics-strict-hint` in privacy mode (logs kept
  at most 7 days).
- `log-folder-path` ("Not written yet" until a log exists), `log-folder-size`, `log-open-folder`,
  `log-copy-path`, `log-clear`.
- `heap-snapshot-save` writes main's and the worker threads' heaps to `userData/heap-snapshots`,
  replacing the last ones; `heap-snapshot-saved` then names the count and folder.

## How to get to it (user POV)

Settings (Cmd+,) → Diagnostics.

## Driving it with launchApiary

Tick `setting-diagnostics-enabled`, Save, reopen the section: `log-folder-path` names
`userData/logs` and `log-folder-size` counts a file. Press `heap-snapshot-save` and wait for
`heap-snapshot-saved` (`drives/features-1-121.verify.ts`).

## Gotchas

- `heap-snapshot-save` and `log-open-folder` open the file manager on the maintainer's screen, off-screen
  window or not. Before either click, replace `shell.showItemInFolder` and `shell.openPath` in main with
  `h.app.evaluate`, record the path asked for and assert on it, as `drives/features-1-121.verify.ts` does.
