# Activity classification

Read with root CLAUDE.md; this covers how a tab's status dot (running / waiting / background / idle / stopped)
is computed. See also [windows-and-tabs.md](windows-and-tabs.md) for the registry that surfaces it.

**`classifyActivity` reads a rendered screen, never the raw pty stream.** That distinction is the
whole subsystem, and it cost two shipped bugs to learn. Claude Code is a full-screen TUI: it
repaints in place, and it positions each word by jumping the cursor (`ESC[12G` between words)
rather than printing spaces. So `Do you want to proceed?` **never appears as those bytes in that
order anywhere in the stream** — a literal match against the stream cannot fire and never did — and
the stream's newlines are not screen lines, so "the last twelve lines" reached back across the
whole session. Every match the old classifier made came from a loose "line ending in a question
mark" fallback, which matched Claude's own prose and the echoed user prompt. The visible result was
an amber "asking you something" dot on a session sitting idle.

`src/main/pty/screen.ts` fixes it at the source: `ScreenBuffers` keeps a headless xterm per pty,
fed each chunk as it arrives, and `PtyManager.screen(id)` reads its grid as plain text. This is
also *cheaper* than what it replaced — the old code ran a global regex and a split over the whole
256KB replay buffer on every poll. `screen()` is that rendered picture, for code that wants to
*read* the terminal; `snapshot()` (see [windows-and-tabs.md](windows-and-tabs.md)) is the same
rendering, handed to a view that wants to *paint* it.

`src/shared/activity.ts` then works on plain text, in this order: `stopped` if the pty is gone,
`waiting` at an unmistakable prompt (`Do you want to proceed?`, a confirm footer, a `❯ 1.` option
cursor), `running` if the spinner shows a live elapsed timer in parentheses (`(2s · thinking)` —
the finished form `✻ Cooked for 2s · done` has none), `running` if anything was printed in the last
two seconds (which is what covers a tab running something that is not Claude), `idle` otherwise,
unless a background task is still in flight (below).
Only the bottom fifteen non-blank lines are scanned, because that is where the furniture lives and
everything above it is conversation.

**Whether a question is open has one answer**, the screen profile's `waiting`
(`ScreenProfile.explain`, `src/shared/screenProfiles.ts`). The dot, the chat's question card, Regent's prompt notes and
every message typed into a terminal (`refuseOverQuestion` in `src/main/terminals/openQuestion.ts`: the message box,
scheduled messages, auto continue, the note after an update) read it, and nothing keeps a second reading.
The words alone do not decide it, since a reply can say or quote them. A question takes the place of
the agent's message box, so with a message box drawn, what is above it is conversation and what is in it is being typed
(`questionPart` in `src/shared/claudeMessageBox.ts`, `composerEnd` in `src/shared/antigravityScreen.ts`). Enter answers
an open question, so a screen that cannot tell counts as one: no message box, a choice's keys under it, or a choice
Claude drew right above it. For an agent whose questions Apiary may not all know (Codex), `takesMessage` also has to
see its message box before anything is typed. `tests/unit/questionOnScreen.test.ts` holds every recorded question, open and quoted, to
all three readers.

**Do not add a "looks like a question" heuristic back.** That was the bug, twice.

**The tests for this are recordings, not inventions.** `scripts/capture-activity-fixtures.mjs`
drives a real `claude --model haiku` through a pty and snapshots the raw buffer at named moments
into `tests/fixtures/activity/` (a `.txt` of bytes, and a `.json` carrying `sinceLastOutputMs` —
the other half of the classifier's input). `tests/unit/activityFixtures.test.ts` renders each one
and asserts its status. Run the capture deliberately, never in CI: it spends real tokens. Add a
scenario by recording it. Hand-written fixtures are what let this ship broken twice — the same
assumption wrote the fixture and the pattern, so they agreed with each other and with nothing else.

The dots are colour *and* motion: a slow breath for `running`, a double-knock pulse plus a marked
row for `waiting`, stillness for `background` (a dot in a
faint ring), `idle` and `stopped`. `ActivityLegend.tsx`, on the Active header,
is the only place that vocabulary is explained — it draws real `.status-dot`s so the legend
animates exactly as the rows do.

## Background tasks

A background task (`run_in_background`) runs with nothing on the screen. A claude whose turn is over
but which still has one in flight is not `idle`: it is `running` while a subagent is among them
(Claude is still at work) and `background` when only commands are left (Claude is done).
`withBackgroundTasks` in `src/shared/activity.ts` makes that call, for both kinds of tab.

- **A terminal tab** is classified by `ActiveTabsService` (`src/main/terminals/activeTabsService.ts`).
  The pty decides first, and the transcript is asked only when that status is `idle`. A dead pty is
  `stopped` and its transcript is never read, because a claude that died with tasks open never writes
  their notifications, so any count would be stale.
- **A chat tab** uses `chatActivity` alone, from the chat's own `backgroundTasks`. The transcript is
  not read.
- **The tasks of a terminal tab** come from `TranscriptService.backgroundTaskList`
  (`src/main/sessions/transcriptService.ts`). It reads the session file from the offset already read
  and feeds each line to a `BackgroundTaskTally` (`src/shared/chatTimeline.ts`): a `run_in_background`
  call stays open until its result reports `running in background with ID`, and a `task_notification`
  closes it, as does the same notification merely queued (a `queue-operation` `enqueue`, read as a
  `task_ended` block): Claude Code often queues it and never delivers it as a message, and a task
  left open kept its tab "running" with nothing running. The first read of a session in a launch
  scans the whole file.
- **A task started before the terminal's own process** is not counted (`startedSince`): it was the
  child of an earlier claude, which was killed before it could record the end, so the file lists it
  as running for good.
- **Either kind** reaches the sidebar as `activeTabsChanged`: a session file write (the watcher) or a
  chat's activity changing (`ChatService`). A chat's state is never broadcast, so the sidebar sees only
  the status.
