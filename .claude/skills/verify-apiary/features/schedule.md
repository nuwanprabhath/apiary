# Scheduled messages

A message set to go to a session at a time, sent by Apiary while it is open or by a one-time OS job
while it is closed (Claude's sessions only) (`src/main/schedule/CLAUDE.md`).

## Sub-features

- Dialog (`schedule-text`, `schedule-date`, `schedule-time`, quick picks `schedule-pick-limit`
  (only when a usage-limit reset time is known), `schedule-pick-hour`, `schedule-pick-tomorrow`; `schedule-save`, `schedule-cancel`,
  `schedule-delete`). Empty text sends "continue"; the default time is five minutes after the usage
  limit resets when a reset time is known, else an hour from now (`schedule-source`, shown only when
  creating, says where the time came from; `schedule-summary` in the dialog reads "Sends …").
- `schedule-open-only` shows whenever OS jobs are off (Windows, `APIARY_OS_SCHEDULER=off`, and every
  headless run, so always under `launchApiary`): it sends only while Apiary is open.
- The bar above the message box (`schedule-bar`, `schedule-chip`; several read "N scheduled
  messages"; a single missed one sets `data-missed`, several never do). Clicking the chip opens
  `schedule-menu`: for one message, Edit, Send now and Cancel (`context-menu-schedule-edit`,
  `-send-now`, `-cancel`); for several, a submenu per message (`context-menu-schedule-<msgId>`)
  whose items are `context-menu-<msgId>-schedule-edit`, `-send-now` and `-cancel`. The sidebar row shows a
  clock (`session-schedule-mark`), hidden while the row is hovered or focused. Notices for messages sent while closed or failed (`schedule-notice`,
  `schedule-notice-dismiss`).

- The OS job that sends while Apiary is closed sends nothing to a session another program has open,
  and leaves that as the notice (`src/main/schedule/scheduledJobs.ts`;
  `tests/integration/scheduledScript.test.ts`).
- The message of a session that is not Claude's is sent only while Apiary is open: the dialog says so
  (`schedule-open-only`), and so does the "/" item.

## How to get to it (user POV)

Right-click a sidebar row or a tab → "Schedule a message…" (disabled until the session has started),
or type "/" in the chat box and pick it (absent when the session's folder is gone).

## Driving it with launchApiary

With chat mode on (`claudeBin` = `tests/fixtures/fake-claude-chat.mjs`, `transcriptChat: true`),
type "/" in `composer-input`, click the `composer-action-option` with `data-action="schedule-message"`;
proof: `schedule-text` is visible. Saving and the bar: `tests/component/schedule.test.tsx`.

## Gotchas

- No e2e spec except the live one (`tests/e2e/live/scheduledMessage.spec.ts`, real Haiku, opt-in).
- An OS job is real (a LaunchAgent, `systemd-run`, `at`): the e2e harness turns OS jobs off.
