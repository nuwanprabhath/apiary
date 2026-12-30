# ADR-0028: A proactive Regent turn acts only through an approved offer or a rule

- **Status:** Accepted
- **Context:** Regent can now start a turn nobody asked for (a signal, a routine, a review). A guarantee
  that it does nothing the person did not approve has to hold when the model is wrong or has been
  steered by text in a session, a merge request or a job log.
- **Decision:** In a proactive turn a write is allowed only by `allows` in `src/main/proactive/gate.ts`:
  an approved offer whose chosen action matches, an `act` rule, or an investigation inside a routine
  that allows it. Every allowed write is reserved through the `Executor` (caps and a pre-flight).
  Beyond the gate, a PreToolUse hook (`resources/residents/regent/turn-guard.mjs`) reads the
  turn's origin file and removes the shell and file writes in every turn but the person's own (`user`,
  `slack`, which keep the normal permission prompt), `bash-guard.mjs` refuses pushes and GitLab writes in
  investigation sessions, and CI writes go through `ci_job` in GitLab's own words.
  Investigation sessions cannot use Edit, Write or NotebookEdit, push, or write to GitLab; their shell
  can still change local files. An optional GitLab token is given to Regent's shells and Apiary's
  `glab` reads; its scope is the person's to set and is not checked, and `git push` uses the user's
  own git credentials, so only the bash guard blocks a push.
- **Alternatives tried:** Prompt rules alone (nothing fails when the model skips one). `--disallowedTools`
  alone (`sh -c '…'` runs the command it names, so a deny list on `Bash(git push:*)` is bypassed).
  A separate chief-of-staff resident (two agents messaging the one person, with two sets of state).
- **Consequences:** A new write tool must call the gate and the executor, or it is refused in a
  proactive turn. The turn guard is a guard, not a sandbox: do not describe it as one. Deny rules are
  unproven against real Claude Code until a claude-compat case exists; the release review tracks it.
- **Enforced by:** `tests/unit/proactive/gate.test.ts`, `tests/unit/proactive/turnGuard.test.ts` and
  `tests/integration/proactive/actOnlyAfterYes.test.ts`. Story: [proactive-regent](../architecture/proactive-regent.md).

## Addendum: status commands

`run_status_command` runs a command in a proactive turn without an offer or a rule. The boundary holds
because the owner wrote the command: Regent chooses only which one runs, never what it does. It passes a
name, and which part of the output it wants to read, which never reaches the command; the stored words run without a shell so nothing in them is expanded, no tool can
write the list, and the output comes back fenced as untrusted text. Text that steers Regent can at worst
run a command the owner already chose. Two alternatives were rejected: a shell with an allowlist of
command patterns, because a pattern leaves the arguments to the model, and arguments passed to a fixed
command, for the same reason. What a command does is the owner's responsibility: Apiary does not check that
it only reads. Enforced by `tests/unit/proactive/statusCommands.test.ts`,
`tests/unit/residents/mcp/statusCommandTool.test.ts` and `tests/unit/proactive/proactiveControl.test.ts`.

## Addendum: turns the person did not start

A note, a cycle and a turn Claude Code opens itself can carry a session's text as their prompt, so the hook
removes the shell and the file writes there too, and Slack messages sent in the person's name. The person's own turn keeps both, which holds only if the
two never share a turn: Apiary writes a line of another class once the running turn has ended, instead of
into it. Rejected: closing a shared turn at its strictest origin alone, because the person's message then
lost its shell whenever a note was running. Enforced by `tests/unit/residents/turnLines.test.ts`,
`tests/unit/proactive/turnGuard.test.ts` and `tests/integration/proactive/turnGuardAtToolTime.test.ts`.
