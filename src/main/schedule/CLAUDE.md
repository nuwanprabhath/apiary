# src/main/schedule: scheduled messages

Read with root CLAUDE.md. A message scheduled for a session goes out whether or not Apiary is open
at that time. The renderer only shows and edits schedules (`src/renderer/features/schedule/`).

## Two senders, one message

- **Apiary open:** `ScheduleService` arms one timer for the soonest schedule (re-armed at least
  every `MAX_TIMER_MS`, so a sleep or a clock change cannot stretch it) and delivers through the
  session's chat (`deliver`, built in `app/scheduleContainer.ts`).
- **Apiary closed:** each schedule also has a one-time OS job (`osScheduler.ts`), added when it is saved,
  except an auto continue's on a Mac, added at quit (`registerForQuit`: macOS notifies for every job): a LaunchAgent in
  the user's LaunchAgents folder on macOS (`launchctl bootstrap`/`bootout`), an enabled `.timer` and
  `.service` in the user's systemd unit folder on Linux (never `systemd-run`: a transient unit lives in /run
  and a reboot loses it; an enabled `Persistent=true` timer comes back and fires a missed time at the
  next start of the user manager, which with no `loginctl enable-linger` is the next login),
  `at` when systemd is not there, `NO_OS_SCHEDULER` (the dialog says "Sends only while Apiary is
  open") when nothing is. The job runs the shell on the script `scheduledJobs.ts` writes to
  bin/apiary-scheduled in userData, with the schedule's id.

They never both send. The script reads `<id>.vars` (single-quoted shell assignments, never
interpolated text), exits if `apiary.pid` names a live process, writes `<id>.running`, records a failed
send if a running claude's session file names the session (never a second claude on it), else runs `claude`
in the session's folder through the login shell, then `<id>.done` with the exit code, and removes
its own OS job last. Apiary, at a schedule's time, first reads `.done` (a notice: sent while closed),
then `.running` (the job is sending: look again every 30 s, never send it too; a `.running` older
than `STALE_RUNNING_MS` is a script that died), and only then sends and removes the job. A schedule
nobody sent within `MISSED_AFTER_MS` is shown as missed, never sent late on its own.

While one is on its way out, the file on disk holds it as a failed notice, not as a message: a crash
in between shows it and never sends it twice. `NotNowError` from `deliver` (a question is open in the
session's terminal and nothing was typed) keeps it, tried again every `NOT_NOW_RETRY_MS` until it is
missed; `state()` marks it `waitingFor: 'answer'` once it is due, so the chip says that and not a time
that has passed. A question that opens after the text was typed makes a notice instead, since the text may
still go when the question is answered.

## Files

- `scheduleStore.ts`: the scheduled-messages.json file in userData (schedules and unseen notices), read through
  validators that drop a damaged entry and keep the rest.
- `autoContinue.ts`: auto continue after a usage limit. The session watcher hands it each changed
  session file (chat and terminal write the same `<synthetic>` "You've hit your limit · resets …"
  line); with auto continue on for the session (`chatSettings[id].autoContinue`, else the global
  `autoContinue` setting) it keeps ONE schedule flagged `auto` at the reset plus two minutes,
  replaced by a later hit, cancelled when the session goes on after the limit line (you wrote, or
  Claude works again: a terminal's claude continues itself), when the setting turns off for the
  session, or when the session is removed. A background task's notification and a slash command are
  `user` entries too, and are not you writing; running into the same limit by writing arms it again. No model is asked. An agent
  with no session files has its limit read from its chat's state (`chatChanged`), so not from its terminal. Wired in
  `app/scheduleContainer.ts` (`createAutoContinue`, `autoContinueSlot`).
- `limitReset.ts`: the default time, five minutes after the usage limit resets, read from Claude
  Code's limit line in the session file.
- Tests: `tests/unit/schedule/`; the real thing with Haiku: `tests/e2e/live/scheduledMessage.spec.ts`.
