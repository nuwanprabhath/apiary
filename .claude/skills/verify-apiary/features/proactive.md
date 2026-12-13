# Proactive Regent

Regent notices what needs the person (a stuck or failed pipeline, a goal at risk, a routine that is due)
and offers the next step; an approved offer runs once. Off by default, and in shadow mode (it only writes
what it would do into Activity) until the person turns that off. Main side: `src/main/proactive/`
(its `CLAUDE.md`), `src/main/app/proactiveContainer.ts`; the offers reach Slack through
`src/main/desk/proactiveDesk.ts`.

## Sub-features

- Settings → Resident agents → Proactive Regent (`proactive-section`): the switch `proactive-enabled`
  (turning it on opens `proactive-consent-dialog`, one box per feature `proactive-consent-<feature>` for
  `proactiveRegent`, `proactiveSlack`, `gitlabWatching`, `presenceDetection`, `learningFromActions`, then
  `proactive-consent-continue`), the switch `proactive-shadow` with `proactive-shadow-help`, hours
  (`proactive-hours`, `proactive-day-<n>`, `proactive-work-start`, `proactive-quiet-start`), Slack reach
  (`proactive-slack-away`, `proactive-slack-outside`), limits (`proactive-limits`), routines
  (`proactive-routines-card`) and the GitLab token card (`proactive-token-card`). Every control saves at once.
- Regent's popup (`resident-badge-regent`, `resident-popup`) has tabs `proactive-tab-chat`, `-offers`,
  `-goals`, `-activity`; `proactive-offer-count` is the badge. An offer is `offer-<id>` with
  `data-state` (`offered`, `approved`, `reported`, `declined` …), buttons Yes / No / Edit… (or numbered
  choices); goals are `goal-<id>`, log lines `activity-<id>`.
- On Slack: the brief is a top-level post and each offer a top-level post of its own; a reply in an
  offer's post (`1`, `yes`, `no`) answers it and the answering message gets a reaction.

## How to get to it (user POV)

Settings (Cmd+,) → Resident agents → Proactive Regent; Regent's badge on the status bar opens the popup.

## Driving it with launchApiary

`tests/e2e/proactiveWorld.ts` (`launchProactive`, `connectSlack`) builds the whole world off-screen: a
stand-in Regent claude scripted with `tests/fixtures/fake-claude-resident.mjs` scenarios (`mcp` steps call
`offer`, `send_brief`, `track_goal`, `watch_item`, `gitlab_read`; a key starting `*` matches a message that
contains it; `capture` keeps an id for `{{name}}`), a stand-in glab (`tests/fixtures/fake-glab.mjs`, its world
is a JSON file, every call is logged), and a Slack over loopback HTTP (`tests/fixtures/fakeSlackServer.ts`,
`APIARY_SLACK_API`). `launchProactive({ fresh: true })` starts with the mode off and nothing consented.
`drives/proactive.verify.ts` turns it on through the consent dialog, seeds one offer through the stand-in
Regent, answers Yes in the Offers tab and checks the glab log. Specs: `tests/e2e/proactive.spec.ts`.

## Gotchas

- A routine fires when its time is already past today, so a spec sets the time to a minute ago and moves no clock.
- Outside work hours with quiet hours elsewhere is what sends important offers to Slack: the world sets
  `workHours.days` to none and puts the quiet window twelve hours away.
- Saving a Slack token needs a keychain: the world passes `--use-mock-keychain --password-store=basic`; without
  them macOS asks the person for a password.
- The real `glab` never runs: `glabPath` is the stand-in, its folder comes first on the PATH (hover cards and the MR desk find `glab` there), and each spec asserts the stand-in's log.
- Answering in Slack marks the reply with a reaction, and the offer's report then follows in the same thread.
