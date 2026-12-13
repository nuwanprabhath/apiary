# ADR-0028: A proactive Regent turn acts only through an approved offer or a rule

- **Status:** Accepted
- **Context:** Regent can now start a turn nobody asked for (a signal, a routine, a review). A guarantee
  that it does nothing the person did not approve has to hold when the model is wrong or has been
  steered by text in a session, a merge request or a job log.
- **Decision:** In a proactive turn a write is allowed only by `allows` in `src/main/proactive/gate.ts`:
  an approved offer whose chosen action matches, an `act` rule, or an investigation inside a routine
  that allows it. Every allowed write is reserved through the `Executor` (caps and a pre-flight).
  Beyond the gate, a PreToolUse hook (`resources/residents/regent/turn-guard.mjs`) reads the
  turn's origin file and removes the shell and file writes for proactive turns, `bash-guard.mjs` refuses
  pushes and GitLab writes in every turn but the person's own (`user`, `slack`, which keep the normal
  permission prompt) and in investigation sessions, and CI writes go through `ci_job` in GitLab's own words.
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
