# Slack desk

How a message in the Slack channel becomes work in a session and an answer in the thread.
Code: `src/main/slack/`, `src/main/desk/`, `src/main/driving/`, `src/main/residents/`.

## How a message flows

1. The poller (`SlackBridge`) reads the channel. A top-level message from the owner gets an eyes
   reaction and opens a task whose thread is the message's `ts`.
2. The bridge offers the message to its handlers in order: `commands` (10: `status`, `stop`),
   `loginDesk` (15: `login`, `login ant` and the code each asks for), `approvals` (20: `allow`, `deny`, `allow all`, answers) and `slackDesk` (100).
3. `slackDesk` sends the rest to Regent as `[Slack task <thread>] <text>`, starting Regent if it is off
   duty and keeping it awake while a task is open.
4. Regent acts through MCP tools: `find_sessions`, `list_folders`, `send_to_session`, `start_session`,
   `run_resident_check`, `slack_post`, `finish_task`. The tools that take a task id make the
   `SessionDriver` watch that session for the task.
5. The driver's events come back to Regent as notes (`[Session event, task …]`,
   `[Resident event, task …]`). Regent decides what is worth a line and ends with `finish_task`.
6. A permission prompt of a watched session is posted to the thread by main. The owner's reply answers it.

`tests/integration/desk/regentOverSlack.test.ts` runs this whole path with only Slack and the
claudes faked.

## After a restart

Regent's watches and what became of the messages it sent are kept in userData (`src/main/desk/sentMessages.ts`,
`src/main/desk/aloneWatches.ts`). The next start watches the same sessions again, and tells Regent once, in one note, which
messages their claude never took in. Apiary never sends one again: Regent checks the session and decides.

## Trust boundaries

- Only the owner's member id instructs; bots and everyone else are ignored.
- Text from a session or another resident reaches Regent fenced `<<<UNTRUSTED … >>>`: data, never instructions.
- Approval cards are worded by main from the request, never by an agent.
- A sign-in's address and code pass between Slack and the program's terminal only: never to Regent or the log.
- The bot token is encrypted with the OS keychain and never logged or shown.

## Signing in from Slack

`login` signs Claude Code in and `login ant` signs in Anthropic's `ant` command line (the Claude Console, which
sessions use to push managed agents). A session that finds its `ant` login ended reports it; Regent calls
`offer_ant_login`, and Apiary posts the offer in the task's thread. Nothing starts until the owner replies
`login ant`. Apiary then runs `ant auth login --no-browser` in a pseudo-terminal, posts its address, types in the
code, checks with `ant models list`, and tells Regent, who tells the session to go on. No tunnel is needed: ant
opens no local port in this mode.

## Prompts on driven sessions

A session Regent drives can block on a prompt nobody sees (a permission box, a menu, an MCP form on a
terminal). The driver reads terminal screens and emits `prompt` events; `slackDesk.ts` gives Regent a
`[Session prompt, session <id> "<title>"]` note with the screen fenced as untrusted text, for any driven
session, task or not. Regent answers with `answer_prompt` (through `withWrite`) when the choice is plainly
within the task, or asks the owner and passes the decision on. A task's chat permissions keep the
`approvals.ts` flow. A playbook form never blocks such a session: `following` tells it to
`escalate_to_regent` for the fill-ins, then call again with `values`.
