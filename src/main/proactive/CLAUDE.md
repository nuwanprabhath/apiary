# Proactive Regent (`main/proactive/`)

Read with root CLAUDE.md. Regent notices what needs the person (a session's question, a failed
pipeline, a due routine), decides whether and how to reach them, and offers the next step. Off by
default; shadow mode (offers recorded, nothing sent or run) on by default.

## Units

| Unit | Owns |
| --- | --- |
| `offers.ts` | `transition`, the only way an offer changes state, and `OfferBook`, the offers in memory |
| `proactiveStore.ts` | the two private userData files (listed in `docs/environment.md`); saves coalesced to one per 2 s |
| `proactiveService.ts` | offers, goals, rule actions and undo for the IPC surface; tells every window after a change |
| `gate.ts` | `allows`: whether a write may run in a proactive turn (an approved offer whose chosen action matches, an `act` rule, or an investigation inside a routine that allows it); a person's own request is never gated |
| `executor.ts` | `Executor`: reserves the caps in one synchronous step, re-reads the subject (pre-flight), then runs the approved action once |
| `hours.ts` | `inWindow`, `inQuiet`, `localDate`: a window crossing midnight belongs to its start's day |
| `presence.ts` | `derivePresence`: here, in Apiary, away or outside hours from a probe and the settings |
| `policy.ts` | `decide`: the reach ladder (drop, wait, wake with a reach) and `BASE_IMPORTANCE` |
| `reach.ts` | `ReachLimiter`: one non-urgent Slack post per 30 minutes, the rest batched |
| `turnGuard.ts` | `writeTurnOrigin` (`<space>/turn.json`); the pure `hookDecision` lives in `shared/turnGuard.ts`, and `resources/residents/regent/turn-guard.mjs` is the PreToolUse hook that repeats the decision (a test runs both): a note, cycle or own turn gets no shell and no file write; a proactive turn gets only `mcp__apiary__*`, ToolSearch, Read, Grep and Glob, plus SendMessage to the one session whose `<cross-session-message>` opened the turn (`peer-reply.mjs` reads the newest non-tool-result line of the transcript, so a later wake closes it again). The hook only denies (it prints nothing to allow, so Claude Code's permission flow still decides), denies on any error, and its settings command exits 2 when `node` fails to start, which blocks; `bash-guard.mjs` tokenises a Bash command and refuses `git push` and GitLab writes in every turn but the person's own (`user`, `slack`) and in investigation sessions (origin `investigation`); a missing origin file denies |
| `agentToken.ts` | `AgentToken`: the optional GitLab token for reads (meant to be read-only; Apiary does not check its scope), sealed by `CodeCipher` in the main proactive file, unsealed per call by `env()` (async, because the cipher is) |
| `investigations.ts` | `Investigations`: the sessions started to investigate an offer, marked in the main proactive file as soon as they have an id; `launchPolicy` gives them `INVESTIGATION_DISALLOWED` (file tools and shell writes), the agent token and the shell guard's settings on every launch, restarts included, and fails the launch when the guard cannot be written (`writeInvestigationGuard`, `investigationGuard.ts`). The slot (`sessionEnded`, `onSlotFree`: the executor's `investigationEnded` listens) is free when the session ends; the mark stays while the store knows the session in any form (archived included; retention never drops it), and no scheduled message goes into it (`scheduleContainer.ts`). A mark is flushed to disk when made. The mark follows the session to its next id (`follow`): a chat's `/clear` (`previousSessionId`), a terminal pty whose session id changes (`followPtys`, from `ClaudeSessionTracker.subscribe`) and a fork (`noteFork`, then the pty's new id); a descendant holds no slot. `startInvestigation` is what `ActionRunner` calls (`app/proactiveStarts.ts`'s `investigationStarter`), and the only way `start_session {investigate: true}` starts one (`ProactiveControl.investigate`, marked under the slot `guard` took); with no starter both refuse, never a plain start. In a git repository it starts in a new worktree; elsewhere its report says it runs in the folder. The runtime frees the executor's slot from `onSlotFree` |
| `wakesInFlight.ts` | `WakesInFlight`: the wakes whose turn has not ended and the routine marker, set once Regent has the routine's wake and only while it is the one in flight |
| `engine.ts` | `Engine`: batches signals into one wake per 30 s, delivers offers by reach (`Deliver` port), approves what an `act` group or rule allows (`offered` returns which it did, and the `offer` tool says so), runs approved offers, backs a rule off on a decline, expires offers; `engineWake.ts` builds the wake texts (check-backs and the situation review due within 30 s of each other share one wake; a routine keeps its own), `awayCard.ts` the text shown on coming back. Both the Regent wake and Slack delivery sit behind `allows(...)` (`PrivacyGate`) |
| `ports.ts` | interfaces for everything outside this folder (glab, sessions, actions, presence, check-backs, goals) |

## Rules

- Why the gate, the guard and the read-only investigations exist, and what the turn guard does not cover:
  [ADR-0028](../../../docs/adr/0028-proactive-regent-acts-only-after-yes.md) and
  [proactive-regent](../../../docs/architecture/proactive-regent.md). Tests: `gate.test.ts`, `turnGuard.test.ts`,
  `tests/integration/proactive/actOnlyAfterYes.test.ts`.
- Regent's jobs stay possible in every origin: `tests/integration/proactive/regentJobs.test.ts` runs each job's tool in a
  user, Slack, note and proactive turn, and `tests/integration/proactive/regentRestart.test.ts` writes everything at its largest and reads it back in
  fresh stores. Calls Regent really made are replayed by `tests/unit/residents/regentRealCalls.test.ts` from
  `tests/fixtures/regent/refusedCalls.json`; add new ones from a Regent transcript with
  `node scripts/regent-refusals.mjs <transcript.jsonl> --merge` (free text is blanked), then set each one's verdict.

- This folder imports only `exec`, `fs` and `log` (`MAIN_EDGES`). The rest of main (driving,
  residents, sessions) is reached through the interfaces in `ports.ts`, which the container fills.
- Every offer state change goes through `transition`: a second answer changes nothing and says who
  answered first.
- Untrusted session text is fenced `<<<UNTRUSTED` … `>>>` wherever it reaches Regent, and the log never
  gets conversation content.
- `gate.ts` matches only what the action itself carries (project, folder). A rule with `jobPattern` or
  `failureKind` never allows a direct tool call; the engine checks those on offers, where the job's
  name and failure kind are known. Only `user` and `slack` turns pass ungated; every other origin is
  gated. `gateKeeper.ts` spends an offer's approval (`delegated`) in the call it allows, once.
- The write tools in `main/residents/mcp/` reach the gate through `ToolDeps.proactive` (`ProactiveControl`),
  never by importing this folder.
- A write from any turn but the person's own (`user`, `slack`) is refused while proactive mode is off or shadow is on; shadow
  records "Would have run: …" (`app/proactiveControl.ts`, `gate`). A write a proactive turn is allowed to make still takes
  `Executor.reserve` and the pre-flight first (`ProactiveControl.guard`), so the caps and own-retry check apply.
- Regent's shells get the optional GitLab token (its scope is never checked) as `GITLAB_TOKEN` (the kind's `env`, unsealed per launch); `gitlab_read` reads under it.
- `answerPart.ts` gives the part of a long answer that was asked for (`fromLine`, `search`, `fields`, `maxChars`), for `gitlab_read` and
  `run_status_command` alike (their arguments: `residents/mcp/answerPartInput.ts`); `gitlabAnswer.ts` is GitLab's use of it and
  hides the values of CI variables. `GlabQueue.agentGet` adds `error_messages` to a failed pipeline: only GraphQL says
  why GitLab made no jobs for it.
- Settings live in `shared/settings/proactiveSettings.ts`; the types in `shared/domain/proactive.ts`.
- `set_routine` (with `list_routines`, in `goalTools.ts`) adds or changes a non-built-in routine through `ProactiveControl.setRoutine`; a routine is made only in a `user` or `slack` turn (`isPersonsTurn`); every other origin is refused. It never grants `allowsInvestigate`: the key is refused, a new routine gets `false` and a replaced one keeps its own value; only Settings → Proactive → Routines sets it, so injected text cannot widen a standing permission.
- `run_status_command` is the one command Regent can run in a turn it starts itself: the owner writes each command in
  Settings → Proactive (`statusCommands`), Regent passes a name and which part of the output it wants, and `statusCommandRunner` (`app/statusCommands.ts`) runs the
  stored words without a shell. The part is cut from what the command wrote and never reaches it. Never give the tool an argument the command sees, and never let a tool write `statusCommands`: either one hands
  Regent a shell. The log names the command only (`logAs` in `exec/run.ts`). Tests: `statusCommands.test.ts`, `proactiveControl.test.ts`.
