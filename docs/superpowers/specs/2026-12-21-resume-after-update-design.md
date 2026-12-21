# Sessions carry on after an update

Date: 2026-12-21. Release: 1.118.0. Approved by the maintainer in conversation (no separate review).

## The problem

Updating Apiary (the banner's restart, or `apiary --update` over SSH) quits it. Every `claude` it
runs dies with it: the turn in progress, background shell tasks, background subagents, a pending
permission prompt. On the next start a restored tab runs `claude --resume <id>`, so the
conversation is back, but claude sits idle and nothing tells it that work was cut off. On a remote
machine updated over SSH, nobody may look at those sessions for hours.

The maintainer's words: "When I update the apiary, I want the sessions that got stopped, not the
ones that was actively running, but the ones that was running background tasks or anything else
that got disrupted that prevent it from continued to work to get notified so they can resume
work." Confirmed in conversation: only sessions that were mid-work (a turn in progress, background
tasks, subagents) or waiting on a question are woken. After a crash or an out-of-memory kill they
are not, by default, because the session's own work may have caused it, and resuming it could
crash Apiary again.

## Requirements

1. **R1. A work log.** Main keeps `interrupted-work.json` in userData (a `JsonStore`). It lists every
   session that is mid-work or waiting on a question, and nothing else. Each entry records:
   - the session id and its kind (`terminal`, `chat` or `resident`, plus the resident's id);
   - whether a turn was in progress;
   - its running background tasks (kind, description, command);
   - the question it was waiting on (text, or a generic line when the text cannot be read).

   The log is rewritten at most every 10 s, and only when its content changed. It is also taken
   once more at the start of `shutdown()`, before anything stops a `claude`, and the timer is
   stopped first so a later tick cannot overwrite it with an empty list.
2. **R2. Classification.** A session goes in the log when it meets any of these:
   - **Terminal**: its pty is alive and its id is a session in the store (shell tabs and `new:`
     pending ptys are not sessions). It is mid-turn when `explainActivity` says `running`, waiting
     when it says `waiting` (the question is `readTerminalPrompt(screen)`), and busy when it is
     idle with `transcripts.backgroundTaskList(id)` non-empty.
   - **Chat**: a live chat that is busy (a turn), has pending permission requests (a question), or
     has background tasks.
   - **Resident**: its chat is busy, has pending permissions, or has background tasks.

   Idle sessions with nothing pending are not logged.
3. **R3. Why Apiary stopped.** Before an update quits Apiary, it writes
   `restart-reason.json` = `{ reason: 'update', from, to, at }`. The paths that write it:
   - every restart path in `UpdateService`: `backend.restart()`, `backend.relaunch()`, and the
     macOS install-after-quit helper path;
   - `apiary --update`, in the command-line process, before it stops the running Apiary.

   On start the file is read once and deleted. Whether the last run crashed comes from the
   existing `stalePid` check (`app/previousRun.ts`): a clean quit removes `apiary.pid`.
4. **R4. Two settings**, in Settings → Updates, both machine settings:
   - `updateResumeInterrupted`, default **on**: "Carry on interrupted sessions after an update".
   - `updateResumeAfterCrash`, default **off**: "Carry on interrupted sessions after Apiary stops
     unexpectedly". It is independent of the first.

   Both are new keys, so no `SETTINGS_VERSION` migration is needed.
5. **R5. The decision at start**, made once, after the services, residents and windows are up:
   - The cause is `update` when the reason file says so and is under 30 minutes old. Otherwise it
     is `crash` when `stalePid` found a stale pid, and `quit` in every other case.
   - Entries are dropped when the log is older than 2 hours, when the session is no longer in the
     store, or when its folder is gone.
   - `update` with `updateResumeInterrupted` on, or `crash` with `updateResumeAfterCrash` on: every
     remaining entry is resumed (R6).
   - Otherwise nothing is resumed. Either way a `log.info` (scope `continuity`) records the cause,
     the counts by state and whether resuming was on. It carries ids and counts only, never a
     description, command or question: the diagnostic log carries no conversation.
   - The log is read before the timer starts, and is not used again.
6. **R6. Resuming**, one session at a time, 3 s apart, with no cap. Each session is resumed with the
   same kind it ran as:
   - **Terminal**: `TerminalService.resume(sessionId)`, then `sendPrompt(sessionId, note)`. This
     needs no window: main owns the pty, and a window that later restores the tab attaches to it.
   - **Chat**: the chat start/send path `SessionDriver` uses for a chat session.
   - **Resident**: `residents.outside.note(residentId, { text: note, label })`. It throws when the
     resident may not run; that is logged and skipped.

   A failure on one session is logged and does not stop the others.
7. **R7. The note** (a pure function). It names the cause and time with `agentTime`, the versions
   for an update, and one bullet per thing that stopped:
   - "the turn you were in the middle of";
   - "background shell task: <description> (`<command>`)";
   - "background subagent: <description>";
   - "you were waiting on the person: <question>".

   Then: "Check what each left behind, rerun what still needs doing, and carry on where you left
   off. If you were waiting on the person, ask again."

   A crash note adds: "If what you were running may have caused this (a heavy build, many agents
   at once), do not rerun it as it was: run it smaller, or ask the person first."

   Text that came from outside Apiary (descriptions, commands, the question) goes through
   `fenceLine` and the other helpers in `shared/text.ts`. It starts with `[Apiary update]` or
   `[Apiary restart]`.
8. **R8. The command-line update says what will happen.** After installing, and before stopping the
   running Apiary, `apiary --update` reads the work log and prints one line. With N > 0 sessions
   mid-work it prints either "N sessions are working; they will be told to carry on after the
   restart." or, when the setting is off, "N sessions are working; they will stop (Settings →
   Updates to carry them on)." With none it prints nothing.

## Out of scope

- A `--when-idle` update.
- A "Resumed after update" badge in the Active section: the note sits in the transcript.
- Resuming after a normal quit.

## Where the code goes

- `src/main/continuity/` (new; a nested `CLAUDE.md`, a row in root `CLAUDE.md`'s map, a
  `MAIN_EDGES` entry):
  - `interruptedWork.ts`: types, classification, the decision and the note, all pure.
  - `continuityService.ts`: the timer, the stores, the shutdown snapshot, the start-time resume.
- `app/containerPaths.ts`: both file paths. `docs/environment.md`: rows for both files.
  `tests/unit/architecture/persistedStores.test.ts`: both stores.
- `shared/domain/log.ts`: the `continuity` scope.
- `shared/settings/schema.ts`: the two settings, added in the spec commit.
- `renderer/features/settings/sections/UpdatesSection.tsx` and `settingsIndex.ts`: the two
  checkboxes, a component test, and the Updates UI scenario.

## Proof

- **Unit tests:** classification, the decision table (cause × settings × age), the note text, the
  service with fakes (the timer writes only on change, the shutdown snapshot, the stagger, a
  failure skipping one session), the reason being written on every `UpdateService` restart path,
  and `cliUpdate` writing the reason and printing R8's line.
- **A live run with real `claude` on Haiku**, by the lead. Sessions in each state: mid-turn (a long
  foreground command), a background shell task, a background subagent, waiting on a permission
  prompt, and idle. Then an update restart. Each of the first four must receive the note and carry
  on; the idle one must get nothing. Then the same run as a crash, once with the crash setting off
  (nothing resumed, the event logged) and once with it on.
