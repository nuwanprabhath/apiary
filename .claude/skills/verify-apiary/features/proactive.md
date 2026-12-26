# Proactive Regent

Regent notices what needs the person (a stuck or failed pipeline, a goal at risk, a routine that is due)
and offers the next step; an approved offer runs once. Off by default, and in shadow mode (it only writes
what it would do into Activity) until the person turns that off. Main side: `src/main/proactive/`
(its `CLAUDE.md`), `src/main/app/proactiveContainer.ts`; the offers reach Slack through
`src/main/desk/proactiveDesk.ts`.

## Sub-features

- Settings → Residents → Proactive Regent (`proactive-section`): the switch `proactive-enabled`
  (turning it on opens `proactive-consent-dialog`, one box per feature `proactive-consent-<feature>` for
  `proactiveRegent`, `proactiveSlack`, `gitlabWatching`, `presenceDetection`, `learningFromActions`, then
  `proactive-consent-continue`), the switch `proactive-shadow` with `proactive-shadow-help`, hours
  (`proactive-hours`, `proactive-day-<n>`, `proactive-work-start`, `proactive-quiet-start`), Slack reach
  (`proactive-slack-away`, `proactive-slack-outside`), limits (`proactive-limits`), routines
  (`proactive-routines-card`) and the GitLab token card (`proactive-token-card`). Every control saves at once.
- Status commands (`proactive-status-card`): `proactive-status-name`, `proactive-status-command` and
  `proactive-status-add` save `{ name, command }` to `proactive.statusCommands`; each entry is
  `proactive-status-item-<name>` with `proactive-status-remove-<name>`. A bad name or a pipe shows
  `proactive-status-error` and saves nothing. Regent runs one with its `run_status_command` tool.
- Holiday (`proactive-holiday`, in the Hours card): `proactive-away-from` and `proactive-away-to` are
  date inputs; once both are set and valid, `proactive.away = {"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}`
  is saved and `proactive-away-summary` reads "Away 10 Jan 2027 – 20 Jan 2027". An end before the
  start ("The end date is before the start date.") or more than 366 days shows `proactive-away-error`
  (role alert) and saves nothing. `proactive-away-clear` empties both and saves `null`. Every day and
  hour in the range, weekends too, counts as away (`src/main/proactive/presence.ts`); Regent sees it in
  its `apiary_status` tool's text ("Away (holiday) until …"), which has no test id.
- Regent's tools for this (`src/main/residents/mcp/`): `offer`, `send_brief`, `track_goal`,
  `watch_item`, `gitlab_read` (it takes `group/project` unencoded, with or without `/api/v4` or a
  leading slash, and reads all under a project's pipelines, jobs, schedules, merge requests, issues,
  repository, releases, labels and environments; variables, artifacts and paths that act are refused:
  `src/shared/gitlabReads.ts`), and
  `slack_new_thread` ([slack.md](slack.md)). In a turn Regent starts on its own `slack_post` and
  `finish_task` are refused and `gitlab_read` needs the GitLab watching consent.
- `gitlab_read` and `run_status_command` take `fromLine`, `search`, `fields` and `maxChars` to read part of
  a long answer. An empty answer (`[]`) comes back as it is; a `fields` name nothing has says so
  (`src/main/proactive/answerPart.ts`; `tests/unit/proactive/`, no drive).
- Escalations: every Claude session Apiary starts gets `escalate_to_regent`
  ([playbooks.md](playbooks.md)); Regent receives a `[Session escalation]` turn and answers with
  `answer_escalation`, which reaches only that session; `list_escalations` shows the open ones, kept in
  `escalations.json`.
- Regent's popup (`resident-badge-regent`, `resident-popup`) has tabs `proactive-tab-chat`, `-offers`,
  `-goals`, `-activity`; `proactive-offer-count` is the badge. An offer is `offer-<id>` with
  `data-state` (`offered`, `approved`, `reported`, `declined` …), buttons Yes / No / Edit… (or numbered
  choices); goals are `goal-<id>`, log lines `activity-<id>`.
- Activity (`activity-tab`) starts with "Refused or failed calls since Apiary started"
  (`activity-refusals`) when Regent made any: one `activity-refusal` per tool and reason, "Refused:
  <tool>, N times" with the last reason. Reaching one needs a Regent turn whose call is refused
  (`tests/component/proactiveTabs.test.tsx` covers it; no drive does).
- Activity also has "Messages to sessions" (`sent-messages`, `sent-message-<id>` with `data-state`).
- On Slack: the brief is a top-level post and each offer a top-level post of its own; a reply in an
  offer's post (`1`, `yes`, `no`) answers it and the answering message gets a reaction.
- A session Regent may not read (another agent's without its Privacy consent) raises no signal and no offer.

## How to get to it (user POV)

Settings (Cmd+,) → Residents → Proactive Regent; Regent's badge on the status bar opens the popup.

## Driving it with launchApiary

`tests/e2e/proactiveWorld.ts` (`launchProactive`, `connectSlack`) builds the whole world off-screen: a
stand-in Regent claude scripted with `tests/fixtures/fake-claude-resident.mjs` scenarios (`mcp` steps call
`offer`, `send_brief`, `track_goal`, `watch_item`, `gitlab_read`; a key starting `*` matches a message that
contains it; `capture` keeps an id for `{{name}}`), a stand-in glab (`tests/fixtures/fake-glab.mjs`, its world
is a JSON file, every call is logged), and a Slack over loopback HTTP (`tests/fixtures/fakeSlackServer.ts`,
`APIARY_SLACK_API`). `launchProactive({ fresh: true })` starts with the mode off and nothing consented.
`drives/proactive.verify.ts` turns it on through the consent dialog, seeds one offer through the stand-in
Regent, answers Yes in the Offers tab and checks the glab log. `drives/features-1-121.verify.ts` adds
and removes a status command (a pipe refused first; `settings.json` holds the saved one), which needs
no consent. Specs: `tests/e2e/proactive.spec.ts`.

## Gotchas

- `fake-claude-resident.mjs`'s `mcp` steps call any of Regent's tools by name, so `slack_new_thread`,
  `list_escalations` and `answer_escalation` can be called; with no escalation open the last two only
  answer empty or refuse. `escalate_to_regent` is unreachable here: it is a worker session's tool, on
  that session's own token, and the chat stand-in (`fake-claude-chat.mjs`) makes no MCP calls; it is
  covered by `tests/unit/escalations/`, `tests/unit/residents/escalationTools.test.ts` and `tests/unit/playbooks/`.

- A routine fires when its time is already past today, so a spec sets the time to a minute ago and moves no clock.
- Outside work hours with quiet hours elsewhere is what sends important offers to Slack: the world sets
  `workHours.days` to none and puts the quiet window twelve hours away.
- Saving a Slack token needs a keychain: the world passes `--use-mock-keychain --password-store=basic`; without
  them macOS asks the person for a password.
- The real `glab` never runs: `glabPath` is the stand-in, its folder comes first on the PATH (hover cards and the MR desk find `glab` there), and each spec asserts the stand-in's log.
- Answering in Slack marks the reply with a reaction, and the offer's report then follows in the same thread.
