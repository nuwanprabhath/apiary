# Proactive Regent

Regent can notice something (a session waiting on you, a failed pipeline, a due routine), decide
whether and how to reach you, and offer the next step. Code: `src/main/proactive/`
([CLAUDE.md](../../src/main/proactive/CLAUDE.md)); the runtime is `createProactiveRuntime` in
`src/main/app/proactiveContainer.ts`. Decision record: [ADR-0028](../adr/0028-proactive-regent-acts-only-after-yes.md).

## Defaults

Proactive mode is off. Shadow mode is on: with shadow on, or proactive mode off, Apiary's write tools
refuse proactive, own, cycle and note turns (`ProactiveControl.gate`), and shadow records "Would have
run: …" instead. Only `user` and `slack` turns (a person asking in Apiary or in Slack) are unaffected.
This covers Apiary's tools only; see "What the guards do not cover". Every action group starts at
`ask`. History rules start in `ask`. The situation review routine is enabled by default; routines
learned from history start off. Pause (`pause 2h`) exists only on the Slack desk and is held in
memory, so a restart ends it.

## The flow

1. Watchers and probes produce signals; the `Engine` batches them into one wake per 30 s.
   Check-backs and the situation review due within 30 s of each other share one wake; a routine keeps its own.
2. `decide` (`policy.ts`) picks drop, wait, or a reach (in Apiary, Slack); `ReachLimiter` allows one
   non-urgent Slack post per 30 minutes and batches the rest.
3. Regent writes an offer. You answer yes, no, a choice or an edit, in Apiary or in the offer's Slack thread.
4. An approved offer, or an `act` rule, runs through the `Executor`.

## What may write

`gate.ts` allows a write in a proactive turn only for an approved offer whose chosen action matches,
an `act` rule, or an investigation inside a routine that allows it. Every allowed write is reserved
through the executor first: the daily cap, the retry cap and the investigation cap apply, and a
pre-flight re-reads the subject. A stale pre-flight supersedes the offer. `gateKeeper.ts` spends an
offer's approval once. CI writes go through the `ci_job` tool, in GitLab's own words.

## Status commands

A turn the person did not start has no shell. To let it check the state of something there, the owner lists
commands in Settings → Proactive → Status commands, each a name and one line, at most 20. Regent calls
`run_status_command` with a name, or with none to list the names. `fields`, `search`, `fromLine` and `maxChars` pick the part of
the output it wants, as in `gitlab_read` (`src/main/proactive/answerPart.ts`), and never reach the command. Any other argument is
refused, and no tool can add, change or remove a command.

`statusCommandRunner` (`src/main/app/statusCommands.ts`) splits the stored line into words
(`src/shared/commandLine.ts`) and runs them without a shell, in the home folder, for at most 30 seconds,
one run of a name at a time. Pipes, `&&`, variables, `~` and globs therefore do not work; they belong in a
script that the command names. An unquoted shell operator is refused when the command is saved.

Regent gets the last 24,000 characters the command wrote, inside the untrusted fence, since a log line or a
job name in it can come from anyone; when it wrote more, Apiary says how much outside the fence. Past 8,000
characters it also says how to read only a part: a hook on the person's machine may shorten a long answer. The diagnostic log gets the command's name only. The tool needs the
`proactiveRegent` consent in every turn but the person's own, and works in shadow mode, as `gitlab_read`
does. Investigation sessions do not have it. Apiary cannot check that a command only reads: that is the
owner's to choose.

## Investigation sessions cannot edit, push or write to GitLab

A session started to investigate an offer (`investigations.ts`) is marked in the main proactive file as
soon as it has an id. Edit, Write and NotebookEdit are denied; it runs in Manual or Plan only, whatever
is chosen in Settings or picked in the chat, so it asks before it acts; the bash guard blocks pushes and GitLab writes, and the deny list refuses a plain `git commit`. Its shell can
still change local files (`sed -i`, redirects, `rm`, a commit behind a wrapper). This holds on every start
path: terminal respawn, resume, fork and reload. The mark follows the session across `/clear` and
fork and survives archive and restore, and a scheduled message into it is refused. When the guard
cannot be written the launch fails.

## The turn guard is a guard, not a sandbox

The guard is a mistake-stopper, not an isolation boundary.

`resources/residents/regent/turn-guard.mjs` is a PreToolUse hook that reads the turn's origin file and denies
everything but Apiary's tools, ToolSearch, Read, Grep and Glob in a proactive turn (and SendMessage back to the session whose message opened it, so a shift's direct message can be acknowledged). In a `note`, `cycle` or `own` turn it denies what runs a command
or writes a file (Bash, PowerShell, Monitor, Edit, MultiEdit, Write, NotebookEdit) or sends a Slack message in the person's name (`slack_send_message`, `slack_schedule_message` of any server), and leaves the rest: text from a session can be
the prompt there. In the person's own turn (`user`, `slack`) the normal permission prompt decides. `bash-guard.mjs` tokenises a
Bash command and refuses `git push` and GitLab writes in investigation sessions (their guard writes the origin `investigation`).

One file holds one origin, so turns of different classes never overlap: Apiary holds a line that would
join a turn of another class and writes it when that turn ends, the person's first (`turnLines.ts`,
[residents](../../src/main/residents/CLAUDE.md)).

## What the guards do not cover

- Local changes by an investigation session's shell (`sed -i`, redirects, `rm`, a commit behind a wrapper).
- Own, cycle and note turns keep every tool but the shell, the file writes and Slack messages in the person's name: web reads, `SendMessage`,
  agents and the person's own MCP servers. Shadow and off stop only Apiary's write tools in them.
- A program Regent is allowed to run that does something else on its own, a tool Claude Code adds
  later that the hook does not name, or anything when Claude Code does not run the hook (the hook
  denies on its own errors, but cannot act if it never starts).
- `git push` credentials: a push uses the user's own git credentials, not the GitLab token below;
  only the bash guard refuses it.

`tests/claude-compat/turnGuard.compat.test.ts` checks the turn guard against the installed Claude Code
(`npm run test:claude-compat`, run by the maintainer at release).

## The GitLab token for reads

Optional. It is set only on the work machine (a remote window cannot set it), and sealed with the
OS keychain (`agentToken.ts`, kept in the main proactive file). It is unsealed per launch and given to
Regent's shells as `GITLAB_TOKEN`, and Apiary's own `glab` reads use it. Apiary never checks the
token's scope (`isAgentTokenOrNull` checks the format only), so it is read-only only if the person
makes it so. It does not stop a push or a GitLab write by itself: the bash guard does. When it cannot
be decrypted, Regent runs without it.

## Privacy

Five features, each with its own consent and a gated start site: `proactiveRegent`,
`proactiveSlack`, `gitlabWatching`, `presenceDetection` and `learningFromActions`
(`PRIVACY_DISCLOSURES` in `src/shared/domain/privacy.ts`). The GDPR review has the full section:
[gdpr-compliance-review.md](../reviews/gdpr-compliance-review.md). Slack side: [slack.md](../slack.md).
Withdrawing `proactiveRegent` withdraws every live offer and stops the engine's wakes.
