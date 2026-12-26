# src/main/slack: the Slack connection

Read with root CLAUDE.md. Apiary's main process talks to Slack's Web API over an injected `fetch`
(no SDK), reads the owner's messages in this machine's channel and can post. Setup for a person:
[docs/slack.md](../../../docs/slack.md). Later packages hang handlers on `SlackBridge.handle`.

- `slackApi.ts`: `SlackApi` and `createSlackApi`; `SlackApiError` and `describeSlackError` (one sentence a person can act on).
- `slackText.ts`: Slack text to plain, Markdown to mrkdwn, `#12`/`!34` linked (`linkReferences`, over `findMentions`), long text split (never inside a code fence). Pure.
- `slackStore.ts`: the state file slack.json in userData (a `JsonStore`): the token **encrypted** by a `CodeCipher` (`fs/codeCipher.ts`), channel, owner id, cursor, tasks, awaiting.
- `slackTasks.ts`: `SlackTasks`, one task per thread; every change is saved.
- `slackFiles.ts`: `SlackFiles`, the files on the owner's messages downloaded (`SlackApi.download`, only from `files.slack.com`) into a `slack-files` folder per thread beside the state file, mode 0600, 50 MB each, pruned a week after a thread's last file; handed on as `SlackInbound.files` (a path, or why not).
- `slackPoller.ts`: pure rules (who counts, stale, yes/no, poll delay). `slackBridge.ts`: the timer and the cycle.
- `slackAwaiting.ts`: `SlackAwaiting`, a stale message's "Still want it?" and its answer. The answer is read once handed over or dropped.

The folder imports only `fs` and `log`: the cipher, the clock, `fetch` and the wake hook are injected by `app/slackContainer.ts`.

## Rules

- Polling only, never Socket Mode: Slack delivers a Socket Mode event to one connection, so two machines would steal each other's messages.
- One timer, re-armed after a cycle ends; never two cycles at once. 429 waits `Retry-After`, any other failure 60 s.
- Every request has a time limit. Stopping the bridge closes the API, which aborts what is outstanding
  (`stopped`, never logged), so quit does not wait for Slack; a message whose file that cut off is read again.
- Only the owner's plain messages (no `bot_id`, no `subtype` but `file_share`) are instructions. First run: the cursor is now.
- The cursor and `lastReplyTs` move only after a message was handed over.
- Each poll reads the newest 200 top-level messages; a parent's `latest_reply` is how a reply is noticed. A thread
  with no task (its task finished over a week ago, or never existed) whose newest reply is after `replyCursor` (when
  the last poll started; the first looks back an hour) is read too: the owner's replies there open a task, when the
  parent is the owner's or the bot's, or when the reply names the bot (`<@bot>`). A thread under an older parent is
  out of reach of polling.
- The token is never in a status, a log line, `settings.json` or a renderer. Log counts and codes, never text.
- Receipts. Every owner message Apiary takes (a top-level one and a reply in a task's thread, each on its own `ts`)
  gets `eyes` and goes on its task's `receipts`. It is **actioned**, and its `eyes` become `white_check_mark`, when
  `bridge.post` to its thread succeeds after it was taken (a reply answering it: Regent's `slack_post`, the
  summary, the auto-reply, `status` or `stop`), when its task finishes (`bridge.finish`), or when a handler names it
  (`actioned(thread, ts)`: an approval answered). A card or notice posted with `answers: false` is Apiary asking,
  not answering, and ticks nothing. A post ticks every message waiting in the thread, so a reply sent while Regent
  is still answering the one before is ticked with it. Reactions are a courtesy: each failure is ignored, and
  `already_reacted` / `no_reaction` are not errors (`reactions:write` covers add and remove).
- Posts link bare `#12` and `!34` to the repository `linkReferences(repo)` names for the thread (the desk's
  `references` piece); none named, no links. Code, `<…>` links and Markdown links are never linked again.

## Add a method or a handler

A Slack method: a function on `SlackApi` (and `createSlackApi`, and `tests/fixtures/fakeSlack.ts`), with its `SlackApiError` mapping in `describeSlackError`.
A handler: `bridge.handle(order, fn)`; return true to consume. Lower `order` is asked first.
A new IPC call: `npm run new -- ipc <name>`, its clause in `tests/contract/clauses/slack.ts`, its fake in `tests/component/fake/slack.ts`.

## Pitfalls

- A message in the same millisecond as the first-run cursor is skipped (`compareTs` is `<=`); tests advance a tick after starting.
- `configure` verifies (`auth.test` and a one-message history) before it answers, so a status is `connected` when it returns.
