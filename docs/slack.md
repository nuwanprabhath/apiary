# Talking to Regent from Slack

Apiary can read your messages in a Slack channel and answer there. Apiary's main process polls Slack's
Web API (no Socket Mode, no public address), so every machine can use the same Slack app and its own channel.

## Set it up

1. Go to <https://api.slack.com/apps>, choose **Create New App**, **From a manifest**, pick your workspace and paste
   `resources/slack/regent-manifest.yaml` (the app is called "Regent", its bot `regent`).
2. **Install to Workspace**, then copy the **Bot User OAuth Token** (it starts with `xoxb-`) from **OAuth & Permissions**.
3. Create one channel per machine (for example `#mac` and `#work`) and invite the bot in each: `/invite @regent`.
4. Find your own member id: your Slack profile, the three dots, **Copy member ID** (it looks like `U01ABCDE2F3`).
   Only messages from this id are instructions; everyone else and every bot is ignored.
5. In Apiary: **Settings, Slack**. Paste the token, name this machine's channel (a name or an id), enter your member id,
   switch it on and press Test.

Use the same token on every machine and a different channel on each. The token is kept in the operating system's keychain
(`safeStorage`); a machine with no keychain refuses to save it. It is never shown again, written to `settings.json` or logged.

## What leaves your computer

Apiary sends Slack your session progress, questions and results (what Regent posts with `slack_post`), and reads your
messages in the channel. Privacy mode (Settings → Privacy, on by default) keeps this off until you allow it: the Slack
section says "Waiting for your OK in Settings → Privacy" and Apiary does not poll. Allow "Slack" there after reading its
disclosure; withdrawing stops the polling and keeps the setup. A Slack that was already on keeps working: the first start
records that as a `migrated` consent, once. Messages waiting for your `yes` are kept encrypted and for at most 24 hours.

## What Apiary does

- It checks the channel every 3 s while a task is open or you wrote in the last 5 minutes, otherwise every 10 s, and at
  once when the computer wakes.
- A top-level message starts a task and gets an :eyes: reaction. Replies in its thread belong to the same task, and
  each reply gets its own :eyes:. When Apiary has posted the answer to a message (or its task is done), the :eyes:
  become :white_check_mark:. Approval cards are questions, not answers, so they leave the :eyes: alone. The bot's
  `reactions:write` scope covers both adding and removing a reaction.
- Issue and merge request numbers in Apiary's posts (`#3273`, `!1713`, `group/project#12`) link to GitLab: to the
  repository of the task's sessions when they are all in one, otherwise to the MR desk's project, otherwise they stay
  plain text.
- A message that waited more than 15 minutes (Apiary was closed) is not carried out until you reply `yes`; `no` drops it.
- With nothing on the machine set up to act on messages, it says so in the thread.

## Using it

- Use one channel per machine (`#mac`, `#work`). Each Apiary reads only its own channel.
- A top-level message is a task, and its thread is the conversation. Reply in the thread to add to the task.
- Regent finds a session (or starts one, in a new worktree if none fits), passes your request on and watches it. It posts milestones only: what it chose, that work started, a question, an approval needed, and a summary at the end with the MR link when there is one.
- Regent can send a message to someone else in your name, now or later: reply `send that to Tom on 4 January at 9 am`
  in the thread. This uses Claude Code's own Slack plugin or connector (signed in as you), not the bot, so Claude Code on
  that machine needs one. Slack holds the scheduled message, so it goes out even when Apiary is closed; see, change or
  cancel it in Slack under **Drafts & sent**, **Scheduled** (Regent cannot). Slack takes 2 minutes to 120 days ahead.
  Regent sends only when your own message asks for it. A card may ask first, with who, when and the text.
- When a session asks permission, the thread gets a card. Reply `allow`, `deny` or `allow all`; `allow all` answers that session's later prompts until the task is done. MR approve and publish cards always need their own `allow`.
- `stop` in a thread interrupts that task's sessions. `status` in the channel lists the tasks. Neither uses a model.
- Files you attach (a screenshot, a log, a PDF, any kind) reach Regent too: Apiary downloads each with the bot token
  into a private folder in its data (`slack-files`, one folder per thread, removed a week after its last file) and tells
  Regent where it is; an image it reads shows as a picture. A file over 50 MB, one Slack offers no download for, or one
  Slack refuses is listed with the reason instead. This needs the `files:read` scope: an app made before it was in the
  manifest gets it under **OAuth & Permissions**, **Bot Token Scopes**, then **Reinstall to Workspace** (the token
  stays the same). Purging Slack messages in Settings → Privacy removes the files too.
- A message older than 15 minutes is asked about first ("Still want it?"); reply `yes` or `no`.
- Apiary must be open on the machine. Regent's schedule may have put it off duty; a message wakes it.
- Only your member id counts. Everyone else, and every bot, is ignored.

## Signing Claude in again from Slack

When Claude's login on the machine stops working, Claude Code ends a resident's turn with an
authentication error. Apiary then posts once, at the top of the channel, that the sign-in has stopped working.

1. Reply `login` in that post's thread (or send `login` as a message of its own).
2. Apiary runs `claude auth login` for the account the residents run under and posts a link to the
   Claude sign-in page. Open it, sign in, and copy the code the page shows.
3. Reply in the thread with only the code. Apiary types it into `claude auth login`, says whether the
   sign-in worked, and restarts the residents so they use it.

`cancel` stops it; it also stops by itself after 10 minutes. The code works once and only with the
sign-in Apiary started. Only your replies count, as everywhere else.

An account with a sign-in token (Settings → Claude → Accounts) does not use the login, so for it the post says
to run `claude setup-token` and paste a new token there instead. A token is never sent over Slack.

## Signing in to Anthropic's `ant` from Slack

Sessions that push managed agents use Anthropic's `ant` command line, which has its own login to the Claude Console.
When a session says that login ran out, Regent posts an offer in the task's thread. You can also start it yourself.

1. Reply `login ant` in any thread, or send it as a message of its own.
2. Open the link Apiary posts, sign in to the Console, and copy the code the page shows.
3. Reply in the thread with only the code, within 5 minutes. Apiary types it into `ant auth login`, checks the sign-in
   with `ant models list` (free) and tells Regent, so the waiting session can go on.

`cancel` stops it. Only one sign-in, `login` or `login ant`, runs at a time. The organisation and workspace stay the
ones your `ant` profile already has.

- Apiary looks for Anthropic's `ant` on your login shell's PATH, then in `~/go/bin`, `~/.local/bin` and Homebrew's folder. It
  passes over Apache Ant, which has the same name. It never installs `ant`; when there is none it posts the install page.
- `ant` uses an exported `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` instead of the sign-in. Apiary tells you when your
  login shell sets one.
- If Claude Code's own login ends, it can switch to this sign-in and bill the Console organisation.

## Proactive messages

With proactive Regent on (Settings → Proactive, and "Proactive Slack messages" allowed in Privacy), Regent posts
to the channel when you are away or outside your hours and something is worth telling you: an offer (what it noticed
and the next step), the morning brief and follow-up reports. Each offer is its own top-level message, and a reply in
its thread is your answer: `yes`, `no`, a choice number, or any other text as an edit for Regent to read. A bare `yes`
on an offer with several choices counts as an edit, so name the number. At most one non-urgent post goes out every
30 minutes; the rest are batched. Posts do not name people unless you ask.

Commands in the channel: `off today` (treats you as outside your hours until tomorrow: routine posts wait, and
what is important or urgent still reaches Slack), `back` (resume), `pause 2h` (pause for a time; a restart
ends it), `brief` (the brief now) and `goals` (your open goals). These answer even when proactive mode is off.

On a work machine, check your employer's policy first: proactive mode sends work data (merge request, pipeline and
session summaries) to Slack and to Anthropic.

Code: `src/main/slack/` ([CLAUDE.md](../src/main/slack/CLAUDE.md)).
