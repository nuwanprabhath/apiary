# Proactive Regent

Regent can notice something (a session waiting on you, a failed pipeline, a due routine), decide
whether and how to reach you, and offer the next step. Code: `src/main/proactive/`
([CLAUDE.md](../../src/main/proactive/CLAUDE.md)); the runtime is `createProactiveRuntime` in
`src/main/app/proactiveContainer.ts`. Decision record: [ADR-0028](../adr/0028-proactive-regent-acts-only-after-yes.md).

## Defaults

Proactive mode is off. Shadow mode is on: with shadow on, or proactive mode off, no proactive, own,
cycle or note turn writes anything, and shadow records "Would have run: …" instead. Only `user` and
`slack` turns (a person asking in Apiary or in Slack) are unaffected. Every action group starts at
`ask`. History rules start in `ask` and routines start off. Pause (`pause 2h` in Slack, or in the
app) is held in memory, so a restart ends it.

## The flow

1. Watchers and probes produce signals; the `Engine` batches them into one wake per 30 s.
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

## Investigation sessions are read-only

A session started to investigate an offer (`investigations.ts`) is marked in the main proactive file as
soon as it has an id. Edit, Write and NotebookEdit are denied; it never runs in `bypassPermissions`
or `acceptEdits`; the bash guard blocks pushes and mutating commands. This holds on every start
path: terminal respawn, resume, fork and reload. The mark follows the session across `/clear` and
fork and survives archive and restore, and a scheduled message into it is refused. When the guard
cannot be written the launch fails.

## The turn guard is a guard, not a sandbox

`resources/residents/regent/turn-guard.mjs` is a PreToolUse hook that reads the turn's origin file and denies
everything but Apiary's tools, Read, Grep and Glob in a proactive turn; `bash-guard.mjs` tokenises a
Bash command and refuses `git push` and GitLab writes in any turn. It does not cover a program
Regent is allowed to run that does something else on its own, a tool Claude Code adds later that the
hook does not name, or anything when Claude Code does not run the hook (the hook denies on its own
errors, but cannot act if it never starts). Deny rules are unproven against real Claude Code until a
claude-compat case exists; the final review tracks that case.

## The read-only GitLab token

Optional. It is set only on the work machine (a remote window cannot set it), and sealed with the
OS keychain (`agentToken.ts`, kept in the main proactive file). It is unsealed per launch and given to
Regent's shells as `GITLAB_TOKEN`. When it cannot be decrypted, Regent runs without it.

## Privacy

Five features, each with its own consent and a gated start site: `proactiveRegent`,
`proactiveSlack`, `gitlabWatching`, `presenceDetection` and `learningFromActions`
(`PRIVACY_DISCLOSURES` in `src/shared/domain/privacy.ts`). The GDPR review has the full section:
[gdpr-compliance-review.md](../reviews/gdpr-compliance-review.md). Slack side: [slack.md](../slack.md).
