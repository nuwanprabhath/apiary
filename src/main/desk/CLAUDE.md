# src/main/desk: Regent's desk over Slack

Read with root CLAUDE.md, [`src/main/slack/CLAUDE.md`](../slack/CLAUDE.md),
[`src/main/driving/CLAUDE.md`](../driving/CLAUDE.md) and
[`src/main/residents/CLAUDE.md`](../residents/CLAUDE.md). The desk joins them: what the owner writes
in this machine's Slack channel reaches Regent, and what Regent and the sessions it drives do comes
back to the task's thread.

- `desk.ts`: `DeskParts` (the bridge, the driver, the residents) and `startDesk`, which starts every
  `DeskPiece` in `DESK_PIECES`, then starts the bridge's poller (so no message arrives before a
  handler exists), and returns one disposer. `index.ts` calls it to start the bridge.

- `slackDesk.ts`: Regent's piece. Handler at order 100 sends every message to Regent as `[Slack task <thread>]`;
  session events and other residents' answers reach Regent as notes with their words fenced `<<<UNTRUSTED`;
  a Slack turn that ended without `slack_post` has its text posted. Hands `residents.setDesk` the controls.
  A watched session with no task reaches Regent as `[Session event, session <id>]`. An empty final answer is
  said in words, a task's turn end with nothing left running says the task is open and that `finish_task` closes it,
  and a turn whose answer starts with the session's `quietWhen` (`watch_session`; kept with the Slack task or the watch, so a restart keeps it; `turnHearing.ts`) is not passed on unless it was interrupted. The first turn end within a minute of an escalation is not passed on either (`EscalationService.takeRecent`), unless interrupted or with background tasks running. `slack_new_thread` (`residents/mcp/notifyTools.ts`)
  posts top-level through `SlackControl.newThread`, which opens the ts as a task Regent owns; outside a person's turn it needs
  `ProactiveControl.reach` to say `slack` (only `urgent` with proactive mode off), 15 minutes between posts (urgent exempt) and 12 a day, in memory.
- **What outlives a restart** is one userData file (`regentRecordStore.ts`), built in `app/regentRecordContainer.ts`:
  - `aloneWatches.ts`: the watches with no Slack task and their `quietWhen`. `slackDesk` watches them again at start
    (a session Apiary no longer knows is skipped), moves them on `/clear`, and drops them on `unwatch_session`,
    `finish_task`, or 30 days without an event; at most 100.
  - `sentMessages.ts`: what became of each message the driver sent (`SessionDriverDeps.sent`): `sent`, then `received`, then
    `answered`, or `notReceived` (its agent ended first), or `refused` (nothing went). A chat says so through its queue; a terminal
    holding a message is looked at every 10 s. What the last run left `sent` is judged at start from the transcript (`takenIn.ts`).
    Regent is told of a `notReceived` message once (`notReceived.ts`: in the "stopped" event when that goes to it, else a
    `[Messages not received]` note), and **nothing here ever sends a message again**. A note Regent accepted counts as told: `residents/keptNotes.ts` carries it over a restart. The log gets ids and states only.
- `deskControls.ts`: the `DriveControl` / `SlackControl` adapters over the driver and the bridge.
- `commands.ts` (order 10): a top-level `status` and a `stop` reply in a task's thread, with no model.
- `loginDesk.ts` (order 15): the sign-ins from Slack, one at a time: it posts the program's page, takes the owner's next
  reply in that thread as the code, and stops on `cancel` or at the limit. The address and the code never reach Regent or the
  log; a `<code>#<state>` that comes when no sign-in waits is taken here too. A thread a resident works in stays its task after.
  What differs is in `signIns.ts` (`SignIn`):
  - `login` (10 minutes): Claude Code, `parts.login`, the default account without its token. A resident's turn Claude Code ended
    by refusing its login (`ResidentTurn.loginRefused`, never the resident's words) gets one top-level offer per 6 hours; `login`
    in its thread, or top-level, starts it, and the residents restart after. An account with a sign-in token is told to make a new token instead.
  - `login ant` (5 minutes, in any thread or top-level): Anthropic's `ant`, `parts.antLogin`. No resident restarts; after
    `ant models list` works Regent gets an `[Apiary sign-in]` note. Regent offers it with `offer_ant_login`
    (`SlackControl.offerAntLogin`: main's words, once an hour per thread, gated as `slack_post`), which starts nothing.
- `approvals.ts` (order 20): a watched session's permission prompts and questions, and a task's
  residents' approval cards, posted to the thread in main's words (a resident's to the open task whose message its claude was
  last given, `SlackTasks.workingIn`, else to its newest); `allow`, `deny`, `allow all` and
  question answers typed back. `allow all` never covers a question or a resident's card. A card goes only when its answer
  was taken; a failed one stays, says why in the thread and can be answered again. The words are `requestText.ts`'s: an agent's
  own choices and terms are shown, escaped, and `allow` is never wider than "this once".
- `proactiveDesk.ts` (order 30): a reply in an offer's thread (its `slack.ts`) is that offer's answer
  (`parseAnswer`, `ProactiveDeskControl.answer`), consumed before Regent's piece; `postOffer` and `postBrief`
  post top-level with `answers: false` and record each ts; an offer has one post (an offer with a `slack` ts, or one being
  posted, is never posted again, and the brief only names it), and `postReport` puts what came of an offer in that post's thread. `commands.ts` also takes `off today`, `back`,
  `pause 2h`, `brief` and `goals`; each says "Proactive mode is off." and does nothing while the control's `enabled()` is false. Text comes from
  `main/proactive/slackFormat.ts`, which never carries code fences or, unless asked, usernames.
  Proactive posts are gated by the `proactiveSlack` consent; the user-facing guide is `docs/slack.md` ("Proactive messages").
- `references.ts`: which repository a post's `#12` and `!34` link to. The one GitLab repository of the task's
  sessions (`repos.ofSession`, the `origin` remote); with none or several, the MR desk's configured project
  (`repos.mrDesk`, an enabled desk first); otherwise nothing is linked. Only Regent and Apiary itself post to
  Slack; the MR desk's answers reach Slack through Regent, so they fall under the same rule.
- `memoryDesk.ts`: `[Apiary memory]` notes to Regent for a killed chat or terminal, another resident
  restarted after a kill, memory pressure (`parts.memory.onPressure`) and an unclean previous run; when
  Regent itself is killed too often it posts in every open task thread instead.
- `regentWatch.ts`: while today is in the person's holiday (`ProactiveDeskControl.onHoliday`), Apiary watches Regent for them:
  a new kind of refused or failed tool call (`ResidentService.onRefusal`, counted per tool and wording by `residents/toolRefusals.ts`; a shell command's own exit code is not one, `isPlainExit`),
  a setup problem, or 6 hours of work with no finished turn inside Regent's schedule (`ResidentName.busy`; hours with nothing to do, or off duty even when kept awake by a Slack task, never count) is one top-level line, each once per run, at most 6 a day.
  The same counts show on Regent's Activity tab (`ResidentStatus.refusals`).
- `deskPiece.ts`: the `DeskParts` (with `repos`, wired in `app/backgroundWork.ts`) and `DeskPiece` types. `DESK_PIECES` runs references, commands, the sign-in, approvals, proactive,
  then Regent's piece, so the cheaper handlers see a message first.

The folder imports `driving`, `fs`, `log`, `residents` and `slack`; nothing imports it but `app`.

## Add a piece

A function `(parts: DeskParts) => () => void` in its own file, added to `DESK_PIECES`. It hangs
handlers on `parts.bridge.handle(order, fn)` and listeners on the driver and residents, and returns
a function removing all of them.
