# Sessions carry on after an update

Read with root CLAUDE.md. The requirements are in
`docs/superpowers/specs/2026-12-21-resume-after-update-design.md`.

An update restarts Apiary, and every `claude` it runs dies with it. This folder remembers which
sessions were mid-work and, on the next start, resumes them with a note saying what stopped.

- `interruptedWork.ts` is pure: the entry types, the classification of a terminal, a chat and a
  resident (`classifyTerminal`, `classifyChat`, `classifyResident`, reusing `explainActivity` and
  `readTerminalPrompt`), the start-time decision (`decideStart`) and the note (`resumeNote`).
- `continuityFiles.ts` owns both userData files, each a `JsonStore`: the work log (the
  log) and the restart reason. They are plain functions over a path, because `apiary --update`
  runs in a process of its own and writes the reason itself (`cliContinuity`).
- `continuityService.ts` takes the log every 10 s (written only when it changed), once more at the
  top of `shutdown()` with the timer stopped first, and resumes at start, 3 s apart.

Rules:

- **Only main's own state.** The ptys come from `PtyManager`, never the renderer's tabs: a
  headless `--background` Apiary has no windows and its sessions still carry on. A pty counts only
  when its id is a session in the store.
- **The log is read before the timer starts**, and never again: the first tick would replace it.
- **Logs carry ids and counts only.** No description, command or question reaches the
  diagnostic log; they go only into the note, fenced with `fenceLine`.
- **A crash does not resume by default** (`updateResumeAfterCrash`): the session's own work may
  have caused it. The cause comes from the reason file (under 30 minutes old) or `stalePid`.
- `update/` never imports this folder: `UpdateService` takes `markUpdateRestart` as a dep, and
  `cliUpdate` takes `markUpdateRestart` and `interruptedCount`.
