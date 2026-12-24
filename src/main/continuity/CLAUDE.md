# Sessions carry on after an update

Read with root CLAUDE.md. The requirements are in
`docs/superpowers/specs/2026-12-21-resume-after-update-design.md`.

An update restarts Apiary, and every `claude` it runs dies with it. This folder remembers which
sessions were mid-work, or idle with live scheduled jobs (CronCreate jobs fire only while that
`claude` runs), and on the next start resumes them with a note saying what stopped.

- `interruptedWork.ts` is pure: the entry types, the classification of a terminal, a chat and a
  resident (`classifyTerminal`, `classifyChat`, `classifyResident`, reusing `explainActivity` and
  `readTerminalPrompt`) and the start-time decision (`decideStart`).
- `resumeNote.ts` is the note, also pure. An entry with a turn, a task or a question
  (`wasInterrupted`) gets the interrupted note, which also lists its jobs; one with only jobs gets a
  note that never says work was interrupted.
- `continuityFiles.ts` owns both userData files, each a `JsonStore`: the work log (the
  log) and the restart reason. They are plain functions over a path, because `apiary --update`
  runs in a process of its own and writes the reason itself (`cliContinuity`).
- `continuityService.ts` takes the log every 10 s (written when it changed, or every 5 minutes so
  `takenAt` stays true), once more at the top of `shutdown()` (`lastSnapshot`), and resumes at start, 3 s apart.

Rules:

- **Only main's own state.** The ptys come from `PtyManager`, never the renderer's tabs: a
  headless `--background` Apiary has no windows and its sessions still carry on. A pty counts
  when the session its claude is on (`sessionOf`, the session tracker's last answer; its own id when the
  tracker has none) is in the store. The entry carries the session id, while screen, output and liveness are
  read by pty id: a session started from "+" keeps its `new:` pty id, and `/clear` moves a pty to another
  session. Two ptys on one session make one entry. A session claude has not written yet is skipped.
- **A resumed terminal runs under its session id.** The saved layout keys the tab by session id too
  (`ptyOverrides` is not saved), so the window's own resume attaches to it instead of starting a second claude.
- **The log is read before the timer starts**, and never again: the first tick would replace it.
- **Scheduled jobs are injected** (`scheduledJobs`, from `KnowledgeService`): `read` costs one `stat`
  per session per take plus the bytes its transcript gained. `lastSnapshot` uses `lastKnown`, which
  reads nothing, and does not wait for a take still running, so a long transcript never delays quit.
- **`lastSnapshot` always writes.** An idle session's entry does not change for hours, and a log
  over 2 hours old is dropped at start.
- **Logs carry ids and counts only.** No description, command, question or job prompt reaches the
  diagnostic log; they go only into the note, fenced with `fenceLine`.
  The chat shows a person the note without the fences (`carryOnNoteShown`, `src/shared/carryOnNote.ts`).
- **A crash does not resume by default** (`updateResumeAfterCrash`): the session's own work may
  have caused it. The cause comes from the reason file (under 30 minutes old) or `stalePid`.
- `update/` never imports this folder: `UpdateService` takes `markUpdateRestart` as a dep, and
  `cliUpdate` takes `markUpdateRestart` and `interruptedCount`.
