# Proactive Regent: a chief of staff that acts before it is asked

- **Date:** 2026-12-12
- **Release:** one release (1.109.0 at the time of writing), built in stages on a release branch
- **Status:** design approved in conversation; implementation plan to follow

## 1. Why

Regent today is reactive: the maintainer asks, Regent finds sessions, drives them and answers.
Every morning the maintainer still checks the nightlies by hand, retries flaky jobs, asks sessions
to look into failures, tells a session to update its MR description after a pipeline run, nudges a
session that stopped on "should I look into it?", and notices stuck pipelines too late (last week
three builds for a prod deploy sat for an hour behind one job pinned to an offline runner).

Proactive Regent watches what matters, understands what the maintainer is trying to get done,
works out the natural next step, and offers it (or, once trusted, does it and says so). It reaches
the maintainer in Apiary while they are at the machine and on Slack while they are away, only for
what is worth an interruption.

Prior art, researched 2026-12-12: Claude Duet (Anthropic; morning brief, background work, asks
before sending, paying, signing or deleting), OpenAI Dots (proactive research is read-only and
cannot message anyone; scheduled checks), xAI Grok Bot (anticipatory, nudges stalled handoffs).
The common shape, adopted here: **watch read-only, propose, act only after a yes, learn trust.**

## 2. Decisions already made

| # | Decision |
| --- | --- |
| D1 | One release, built in stages that may run in parallel. |
| D2 | Apiary runs on the always-on work machine, so the proactive clock is an in-app timer; no OS wake jobs. |
| D3 | Architecture: watchers emit typed signals, a pure policy decides whether to wake Regent and how to reach the user, Regent judges content and writes offers (approach 2 of 3). |
| D4 | Autonomy: every action group starts at **ask**; Regent learns from answers and offers to stop asking. Learned autonomy applies inside confirmed goals unchanged; a goal never widens it. |
| D5 | Learning sources: the user's answers plus an action log of what they do from now on (actions, no text). "Learn from my history" is an optional button. |
| D6 | The user's workflow lives in **routines** (settings), never in Apiary's code. Apiary stays generic. |
| D7 | Regent reads the nightly pipelines directly with read-only `glab`; it does not wait for the release board (a separate GitLab CI schedule, 7:00 then every 2 h, Adelaide). The board's own health is something Regent watches. |
| D8 | Answers on Slack are typed replies in the offer's thread (polling only; no interactive buttons, which need a public URL). |
| D9 | GDPR: proactive mode is off by default and each new processing has its own consent (ADR-0024 pattern). |
| D10 | Shadow mode for rollout: Regent does everything except reach the user and act, and logs its offers to the Activity tab. |

## 3. Architecture

```text
 watchers ──signals──▶ policy (pure) ──▶ Regent claude (judges, writes offers)
    ▲                    ▲     ▲                    │
 sessions, pipelines,  presence  settings +          ▼
 MR desk, clock        (memory   learned rules   offer ledger ──▶ Apiary / Slack
                        only)                          │                 │
                                                       ▼         yes / no / edit
                                        execute via existing tools ◀─────┘
```

New folder `src/main/proactive/`, composed in a new `app/proactiveContainer.ts`, imported by
nothing but `app` (same rule as `desk`). It depends on `residents`, `driving`, `slack` (through
the desk), `privacy`, `fs` and `log`.

| Unit | Responsibility | Pure? |
| --- | --- | --- |
| `presence.ts` | Current presence from injected probes (system idle seconds, screen lock, window focus, front tab, session seen state). Recomputed every 30 s and on events. Never persisted. | derivation pure, probes injected |
| `watchers/sessions.ts` | Session signals from `ChatService` state, session-driver events and the transcript catalog. | no |
| `watchers/pipelines.ts` | Read-only polling of watched items through `glabQueue`; anomaly detection. | detection pure (`anomalies.ts`) |
| `glabQueue.ts` | Every `glab` call the feature makes: one batched `glab api graphql` per project per tick (all its watched pipelines, jobs and schedules in one process), at most 2 `glab` processes at once, through `createExec`. | batching pure |
| `baselines.ts` | Per `(project, jobName)` queue p90 and run median from the last 20 runs, in memory, 6 h TTL. Runner availability is not cached here (§5). | no |
| `watchers/residents.ts` | MR desk signals from `mra signals --json` after each MR desk cycle. | parse pure |
| `watchers/clock.ts` | Routines and Regent's check-backs; one timer, capped re-check like `ResidentClock`. | due-calc pure |
| `policy.ts` | `decide(signal, presence, settings, rules, now) → Decision`. | pure |
| `reach.ts` | Rate limit, batching, quiet hours, morning-brief delivery. | pure |
| `offers.ts` | The one owner of offers and their state machine. | state machine pure |
| `goals.ts` | The goal board: inferred, confirmed, done, dismissed; watched items. | pure model |
| `learning.ts` | Answers + action log → suggested rules and routines; back-off. | pure |
| `actionLog.ts` | Appends action events written by Apiary code only. | no |
| `historyScan.ts` | One-off "Learn from my history"; returns suggestions, keeps nothing. | no |
| `gate.ts` | The "act only after yes" check used by Regent's write tools. | pure |
| `executor.ts` | Runs an approved or rule-allowed `OfferAction`: synchronous check-and-reserve of the caps, then a pre-flight re-read of the subject's state, then the action (§6.1). | no |
| `turnGuard.ts` | Writes `<space>/turn.json` (the running turn's origin) and the PreToolUse hook that reads it (§3.2). | hook decision pure |
| `snapshot.ts` | The compact situation snapshot (ids and states, no transcripts) sent with each proactive turn. | pure |
| `proactiveStore.ts` | Two `JsonStore`s, `private: true`, saves coalesced to at most one per 2 s: `proactive.json` (offers, goals, check-backs) and `proactive-actions.json` (the action log). Compaction in §9. | no |

### 3.1 Contracts (the shared types every stage builds against)

These live in `src/shared/domain/proactive.ts` so main, renderer and tests share them. They are
written first (stage S0) so later work can proceed in parallel.

```ts
export type Presence =
  | { kind: 'here'; sessionId: string | null }        // window focused, input < 2 min
  | { kind: 'inApiary'; idleSeconds: number }
  | { kind: 'away'; sinceMs: number; reason: 'idle' | 'locked' | 'asleep' }
  | { kind: 'outsideHours'; reason: 'hours' | 'dayOff' | 'offToday' }

export type Importance = 'minor' | 'important' | 'urgent'

export type ActionGroup = 'nudgeSession' | 'investigate' | 'ciWrite' | 'mrViaSession' | 'startWork'
export type GroupMode = 'act' | 'ask' | 'off'

export type SignalKind =
  | 'sessionQuestion' | 'sessionStalled' | 'sessionDied' | 'pipelineNotFollowedUp'
  | 'pipelineStuck' | 'pipelineOverrun' | 'pipelineBlocked' | 'pipelineFailed' | 'pipelineFinished'
  | 'mrConflict' | 'mrPipelineFailed' | 'mrPipelineRequested' | 'mrDraftsStale'
  | 'routineDue' | 'checkBackDue' | 'goalItemChanged' | 'reviewDue'

export interface Signal {
  id: string; kind: SignalKind; at: number
  subject: SubjectRef                // what it is about: a session, pipeline, job, MR, routine
  goalId?: string
  baseImportance: Importance
  facts: Record<string, string | number | boolean>   // ids, states, durations; never free text
  untrustedText?: string             // a session's words, fenced <<<UNTRUSTED when sent to Regent
}

export type SubjectRef =
  | { type: 'session'; id: string }
  | { type: 'pipeline'; project: string; id: number }
  | { type: 'job'; project: string; id: number }
  | { type: 'schedule'; project: string; id: number }   // "the latest pipeline of schedule X"
  | { type: 'mr'; project: string; iid: number }
  | { type: 'routine'; id: string }
  | { type: 'checkBack'; id: string }

export type Decision =
  | { route: 'drop'; why: string }
  | { route: 'wait'; recheckAt: number; why: string }
  | { route: 'wake'; reach: Reach; why: string }
export type Reach = 'none' | 'inApp' | 'slack'

export type OfferAction =
  | { kind: 'sendToSession'; sessionId: string; message: string; resumeFirst?: boolean }
  | { kind: 'startSession'; folderId: string; worktree?: { name: string; branch: string }; message: string; investigate: boolean }
  | { kind: 'askResident'; residentId: string; message: string }
  | { kind: 'ciJob'; op: 'retry' | 'cancel'; project: string; jobId: number }

export type OfferState =
  | 'offered' | 'approved' | 'declined' | 'edited' | 'delegated' | 'reported' | 'expired'
  | 'withdrawn'                      // a consent was withdrawn
  | 'superseded'                     // the pre-flight found the situation already changed (§6.1)

export interface Offer {
  id: string; createdAt: number; expiresAt: number
  group: ActionGroup; importance: Importance
  goalId?: string; signalIds: string[]
  summary: string; why: string
  choices: OfferAction[]             // 1..3; the user picks one by number, or yes = choice 1
  state: OfferState
  answers: { at: number; via: 'slack' | 'apiary'; text: 'yes' | 'no' | number | { edit: string } }[]
  reports: { at: number; text: string }[]
  autonomous: boolean                // executed under an act rule, not an answer
  slack?: { channel: string; ts: string }
}

export interface Goal {
  id: string; title: string; status: 'inferred' | 'confirmed' | 'done' | 'dismissed'
  deadline?: number; createdAt: number
  sources: SubjectRef[]              // sessions and Slack threads it was inferred from
  watching: SubjectRef[]
  standing?: { routineId: string }   // a routine's standing goal ("nightlies healthy")
}

export interface LearnedRule {
  id: string; group: ActionGroup; mode: GroupMode
  scope: { project?: string; scheduleId?: number; jobPattern?: string; failureKind?: FailureKind; folderId?: string }
  source: 'suggested' | 'user'; createdAt: number
  evidence: { offerIds: string[]; actionIds: string[] }
  limits?: { oncePerPipeline?: boolean }
}
export type FailureKind = 'timeout' | 'offlineFlake' | 'infra' | 'regression' | 'unknown'

export interface Routine {
  id: string; name: string; enabled: boolean
  days: number[]; time: string        // local "HH:MM", days 0-6 (0 = Sunday)
  deliverBy?: string                  // "HH:MM"; the brief is sent by then
  instructions: string                // the user's words
  builtin?: 'situationReview' | 'morningTriage'
  allowsInvestigate: boolean          // its instructions ask for investigation sessions
}

export interface ActionEvent {
  id: string; at: number
  kind: 'jobRetried' | 'jobCancelled' | 'answeredSessionQuestion' | 'openedItem' | 'answeredOffer' | 'sentToSession'
  subject: SubjectRef
  label?: string                      // Regent's label of the kind, e.g. "told it to investigate"; never message text
}
```

### 3.2 "Act only after yes" is code, not prompt

- `ResidentTurnOrigin` gains `'proactive'` (a turn started by the policy, a routine or a check-back).
- In a proactive turn, Regent's write tools (`send_to_session`, `start_session`, `interrupt_session`,
  `ask_resident`, `run_resident_check`, `ci_job`) call `gate.allows(call, offers, rules)`. The call must
  name an approved offer whose chosen action matches, or match an `act` rule within its limits.
  Otherwise the tool returns an error result naming `offer` as the way forward.
- Outside proactive turns (the user asked in Apiary or on Slack) behaviour is unchanged, except
  `ci_job`, which always shows its card unless an approved offer or act rule covers it.
- CI writes go through `ci_job`: main reads the job from GitLab, builds the card in GitLab's words
  ("Cancel `deploy-image` #123 on pipeline 456, queued 58 min"), and runs `glab ci retry|cancel`
  itself, under the user's own `glab` login, on yes.
- Approve, merge, push and GitLab posts keep their existing click-only cards; no rule can make them `act`.

**Closing the shell around the gate.** A `--disallowedTools` pattern matches a command as typed;
`sh -c`, `env glab …`, a script file or a Python subprocess gets past it. Three layers, strongest last:

1. **Prefix blocks, every turn.** Regent's `toolPolicy` disallows `glab ci retry|cancel|run|delete|trigger`,
   `glab api` with a write method, `glab mr merge|approve|note|close` and `git push`. This only catches
   the obvious call; it is not relied on.
2. **No shell in proactive turns.** Regent's claude is one long-lived process, so its tool set cannot
   change per turn. Instead main writes `<space>/turn.json` (`{ origin }`) before each turn's first
   message (`turnGuard.ts`; a turn claude starts itself keeps the last origin), and Regent's
   `--settings` file (the mechanism `claudeSettings.ts` already uses for the PATH hook) adds a
   PreToolUse hook. While the origin is `proactive`, it allows only `mcp__apiary__*` and the read-only
   built-ins (Read, Grep, Glob) and denies everything else: Bash, Write, Edit, Agent, and the user's
   own MCP servers (a GitLab MCP server could write). So a proactive turn can only act through
   structured tools. It reads GitLab through a new `gitlab_read` tool: main runs an allowlisted read
   (`glab api` GET on pipelines, jobs, schedules, runners, MRs) through `glabQueue` and returns JSON.
   Work that needs a shell (running the pipeline-analysis skill) is delegated to an investigation
   session. Reactive turns keep the full shell, as today.
3. **A read-only GitLab token for agents (optional, recommended).** Settings → Regent → Proactive
   takes a `read_api` personal access token, stored encrypted like the Slack token (`CodeCipher`,
   never shown again, never logged). When set, Regent's claude and every investigation session get
   `GITLAB_TOKEN=<it>`, which `glab` prefers over its config, so a write from their shells fails at
   the server however it was typed. Main's own `ci_job` runs without it, under the user's login. Until
   one is set, Settings says that investigation sessions' shells could still reach a GitLab write.

The hook is proven on the installed Claude Code by a case in `npm run test:claude-compat` (real
Haiku), which the release check already runs; the unit test covers the hook's decision table.

## 4. Presence and reach

### 4.1 Presence

| State | Rule (defaults) |
| --- | --- |
| here on S | Apiary focused, input < 2 min, S's tab in front |
| in Apiary | input within the away threshold, not looking at S |
| away | idle ≥ 30 min, screen locked, or asleep — only with away detection on |
| outside hours | outside work hours, a day off, or "off today" |

With away detection off, presence uses only the clock: inside hours is `inApiary`, outside is
`outsideHours`. No idle, lock or focus probe runs. Probes: `powerMonitor.getSystemIdleTime()`,
`lock-screen`/`unlock-screen`/`suspend`/`resume`, `BrowserWindow` focus, and the front tab and
seen state from the renderer's existing tab state.

### 4.2 Importance

Each `SignalKind` has a base importance (table in `policy.ts`). Regent may move it one step when it
writes the offer, with a reason. Minor: an MR pipeline job failed, a turn finished. Important:
nightly regressions, an MR conflict, a session waiting 30+ min, the release board not updating.
Urgent: a deadline today at risk (a blocked RC, a stuck prod build), a long run blocked on a prompt.

### 4.3 The ladder (`policy.ts` + `reach.ts`)

| Presence | minor | important | urgent |
| --- | --- | --- | --- |
| here on S | drop | drop | drop |
| in Apiary, S unseen 15 min | act if allowed, else in-app list | in-app nudge | in-app nudge |
| away (in hours) | act or hold for "while you were away" | Slack | Slack |
| outside hours | hold | Slack, not in quiet hours | Slack, even in quiet hours |

- Seen cancels: opening S during the wait drops the signal.
- Slack: one top-level post per offer (or per batch), at most one non-urgent post per 30 min;
  more waits and is batched.
- Return: away → here shows one "while you were away" card (done for you, waiting for you, held).
- Answer anywhere: first answer wins; the other copy is updated.
- A routine's `deliverBy` brief ignores the rate limit and follows the ladder for where it goes.
- "off today" / "back" (Slack command or toggle) makes the day `outsideHours`.
- Shadow mode: every reach becomes an Activity entry; nothing is posted or executed.

### 4.4 Settings (`proactive`, machine-scoped)

A new key, so no `SETTINGS_VERSION` bump or migration: a missing key takes its default (`src/main/CLAUDE.md`, "A missing setting over IPC means unchanged"). A later change to one of these defaults needs the bump and a migration.

| Field | Default |
| --- | --- |
| `enabled` | false |
| `shadow` | true |
| `workHours` | Mon–Fri 08:30–17:00, machine time zone (separate from Regent's duty schedule; while enabled, signals wake Regent at any hour) |
| `quietHours` | 21:00–06:30 |
| `awayDetection` | `{ enabled: false, awayAfterMinutes: 30, lockCountsAsAway: true }` |
| `slackWhenAway` / `slackOutsideHours` | `'important'` (or `'urgent'`) |
| `unseenWaitMinutes` | 15 |
| `groups` | every `ActionGroup` → `'ask'`, except `investigate` which is `'act'` inside routines with `allowsInvestigate` and `'ask'` elsewhere |
| `rules` | `[]` (learned rules) |
| `routines` | the two built-ins, `morningTriage` disabled until edited |
| `reviewEveryMinutes` | 60 (work hours only) |
| `maxAutonomousPerDay` | 20 |
| `maxInvestigations` | 3 |
| `nameUsersInSlack` | false |
| `desktopNotifications` | true |
| `offToday` | null, or the date it applies to |

The optional agents' `read_api` GitLab token (§3.2) is not a setting: it is kept encrypted in
`proactive.json` beside the offers, and the renderer only learns whether one is set.

## 5. The big picture: goals and situation review

- **Goals** come from what the user tells Regent, from what Regent reads in sessions (topic
  summaries and watched turns), and from routines (standing goals). An inferred goal is shown as
  *inferred*; Regent never acts on it without asking until it is confirmed. Dismissing one is a
  learning signal.
- Regent tools: `track_goal`, `update_goal`, `watch_item(goalId, subject)`.
- **Watching**: each pipeline, schedule or MR on a goal is polled read-only every 2 min while its
  goal is due today, otherwise every 10 min, and stops when the goal is done or dismissed.
- **Anomalies** (`anomalies.ts`, pure, from recorded `glab` JSON):
  - *stuck*: a job queued longer than the p90 of its last 20 runs' `queued_duration`, or 15 min
    with no history; when the runners API is readable, whether any online runner matches its tags.
    The p90 and median come from `baselines.ts` (6 h TTL), so a 2-minute poll fetches only the
    current pipelines. Runner availability is fetched only once a job has passed its stuck
    threshold, and kept 2 minutes at most: a runner going offline is the thing being detected;
  - *overrun*: running more than 2× its median duration;
  - *blocked*: a manual job or an approval holding later stages;
  - *failed*, *finished* (finished drives follow-ups).
- **Situation review**: in work hours every `reviewEveryMinutes`, and on any `goalItemChanged`,
  Regent gets `snapshot.ts`'s compact view (goals, item states, open offers, active sessions; ids
  and states, never transcripts) and is asked what is at risk, what the natural next step is, and
  what it would offer. Skipped when nothing changed; paused above Regent's usage pause.
- Example (the stuck prod builds): goal "Prod deploy today" inferred from the session asked to find
  the dev, staging and prod builds; the three pipelines are watched; `deploy-image` queues 58 min,
  pinned to an offline runner → urgent offer: "1 cancel it so the rest continue, 2 retry with tag X".

## 6. Offers, autonomy and learning

- Offer lifecycle: `offered → approved | declined | edited → delegated → reported`, or `expired`
  (end of the next work day; 2 h for urgent), `withdrawn` (consent withdrawn) or `superseded`.

### 6.1 Executing an action safely

- **Transitions are compare-and-set.** `offers.ts` changes state synchronously and only from the
  expected state: the first `offered → approved` wins and is the only one that starts execution. A
  second answer (yes on Slack in the same second as Approve in Apiary) changes nothing and is
  answered "Already approved in Apiary at 7:02".
- **Caps are reserved, not counted afterwards.** Main is single-threaded, but Regent can issue
  parallel tool calls and a routine can fire beside a signal. `executor.ts` checks
  `maxAutonomousPerDay`, `maxInvestigations` and one-retry-per-job and takes the slot in the same
  synchronous step, before any `await`; a failed action gives the slot back. `gate.ts` stays pure;
  the reservation lives in `offers.ts`.
- **Pre-flight before acting.** An answer can come 40 minutes later. Just before running the action,
  the executor re-reads its subject: a `ciJob` retry needs the job still failed (a cancel, still
  queued or running); a `sendToSession` needs no turn in that session since the offer was made that
  answers it (the user or the session already moved on). If the situation changed, the offer becomes
  `superseded`, nothing runs, and the user is told why ("You retried it yourself at 7:12"). A
  superseded offer the user caused is also an action-log entry.
- An edit is free text Regent interprets into a new choice; it asks back when unclear.
- Delegation runs the chosen `OfferAction` through the existing tools; Regent follows up with
  `report_offer` in the same thread and card.
- **Rule suggestion**: three approvals in 30 days of the same group and scope with no decline, or
  the action log showing the user doing it themselves on four days in a window. Regent asks once:
  "Retry timed-out offline jobs on the dev/1.0.13 nightly without asking from now on?"
- **Back-off**: a decline of something a rule would have allowed turns the rule back to `ask` and
  says so.
- **Guard rails no rule overrides**: one retry per job per pipeline; `maxAutonomousPerDay`; never
  while an approval for the same subject is open; every autonomous action listed in Activity, the
  brief and "while you were away", with Undo where GitLab allows (cancel a retry).
- **Action log** (written by Apiary only): jobs the user retried or cancelled (the pipeline watcher
  sees the new job's user), offers answered, sessions' questions answered (Regent labels the kind in
  its next review; only the label is kept), watched items opened.
- **Learn from my history**: reads past sessions once under the digest's existing consent, shows
  its disclosure each run, returns suggested rules and routines with the sessions each came from;
  the user ticks what to keep; the scan is discarded.

## 7. Routines and babysitting

### 7.1 Routines

Fired by `watchers/clock.ts` as `[Routine <name>]` with the instructions and a snapshot. Regent can
`remind_me_at(time, about)` within one. Built-ins: **Situation review** (only its frequency is a
setting) and **Morning nightly triage**, a template the user edits. For the maintainer it reads:

> Weekdays, deliver by 06:45. For each nightly schedule (dev/1.0.13, paratoo/dev/1.0.13):
>
> 1. Still running → say so with an ETA and check back when it finishes.
> 2. Read its diagnose report (fall back to my gitlab-pipeline-analysis skill).
> 3. Passed on retry → one line. Offline or timeout flake → offer a retry and report the result.
>    Real regression → investigate the root cause in a worktree session per cluster, then ask me
>    whether to create MRs.
> 4. Check the release board's last run; if it failed or is over 3 h old in hours, offer to have
>    its session fix it.
> 5. Send me the morning brief.

**Investigation sessions** (`startSession` with `investigate: true`): a new worktree; the session's
claude gets `--disallowedTools` for `git commit`, `git push`, `glab mr create` and GitLab writes, so
it can read, run tests and debug only. MR creation is a separate `startWork` offer; on yes the
investigating sessions are told to create the MRs. At most `maxInvestigations` at once.

### 7.2 Babysitting signals

| Signal | Detection | Offer (group) |
| --- | --- | --- |
| `sessionQuestion` | turn ended asking whether to continue; unanswered and unseen for `unseenWaitMinutes` | "tell it: yes, look into them" (`nudgeSession`) only when Regent judges yes is the natural answer; otherwise flag it |
| `pipelineNotFollowedUp` | a session started a pipeline (tool calls or a pipeline URL in its output); it finished; the MR description, drafts or the reviewer's "please run a pipeline" thread were not updated | "tell S to add pipeline N to !M's description and update the draft reply" (`mrViaSession`); a dead S is resumed first |
| `mrPipelineFailed` | pipeline watcher on MRs owned by a session (Apiary's existing session ↔ branch ↔ MR link) | retry if flaky-looking, else ask the session to investigate (`nudgeSession`) |
| `mrConflict` | MR desk signal | ask the owning session to rebase and resolve (`mrViaSession`); no owner → new session (`startWork`) |
| `sessionDied` / `sessionStalled` | process died mid-task; a turn running 2× its usual length with no output | resume, or interrupt and ask where it is stuck (`nudgeSession`) |
| permission prompt while away | already relayed to Slack | unchanged |

**MR desk signals**: the vendored mra gains `mra signals --json` (conflicts, failed MR pipelines,
threads asking for a pipeline, stale drafts), run by main after each MR desk cycle and parsed into
`Signal`s. `npm run test:mra` covers it. Scout signals are out of scope.

## 8. Screens

### 8.1 Slack (the machine's channel)

- Each offer is a top-level post mentioning the owner, numbered choices, "Reply 1, 2, no, or tell
  me what to do instead"; follow-ups in its thread.
- Morning brief: one post (Nightlies, Done for you, Needs your answer, Goals at risk); each offer
  a thread reply of its own. Batches use the same shape.
- Commands (`desk/commands.ts`, no model): `off today`, `back`, `pause 2h`, `brief`, `goals`.
- Content: summaries, ids and links; never session text, code or diffs; people named only with
  `nameUsersInSlack`.
- A new desk piece `desk/proactiveDesk.ts` maps replies in offer threads to offer answers, ahead of
  Regent's piece.

### 8.2 Apiary

- Regent's badge: count of open offers, coloured by the highest importance.
- Regent's popup: tabs **Chat · Offers · Goals · Activity**. Offer cards: summary, Yes / No / Edit…,
  Why ▸, state when answered elsewhere. Goals: status, watched items, Confirm / Edit / Dismiss for
  inferred. Activity: autonomous actions with Undo; the "while you were away" card; shadow-mode
  entries.
- A message Regent sends into a session is labelled **from Regent**; the session's tab shows a
  marker ("Regent nudged · 7:02").
- Desktop notification for an important in-app nudge while Apiary is not in front.
- Settings → Regent → Proactive: §4.4's fields, the groups table (act / ask / off), learned rules
  (scope, mode, evidence, edit, delete), routines (name, days, time, deliver by, instructions,
  on/off, Run now), Learn from my history, the two limits, shadow mode, and the agents' read-only
  GitLab token (set or clear; a warning while none is set).
- Turning proactive mode on opens the consent dialog (§9), one unticked box per feature.

## 9. GDPR

New `PRIVACY_FEATURES`, each with a `PRIVACY_DISCLOSURES` entry and a gated start site
(`tests/unit/architecture/privacyGated.test.ts`):

| Feature | Recipient | Sends or uses | When |
| --- | --- | --- | --- |
| `proactiveRegent` | Anthropic | snapshots: goal titles, pipeline/job/MR states, session topic summaries, fenced session excerpts when an offer needs them | on signals, routines and reviews, unprompted |
| `proactiveSlack` | Slack | offer summaries, ids, links, the brief, follow-ups | when the ladder says Slack |
| `gitlabWatching` | your GitLab server | polls of watched pipelines, jobs, runners, MRs | every 2–10 min while watched |
| `presenceDetection` | nobody (this computer) | system idle, screen lock, window focus | every 30 s, current state only |
| `learningFromActions` | nobody locally (labels reach Anthropic under `proactiveRegent`) | the action log | as actions happen |

- "Learn from my history" is a click (direct invocation) but shows its disclosure every run.
- Minimisation: presence never persisted; the action log holds no message text; snapshots are ids
  and states; Slack gets summaries and links; people not named in Slack by default.
- Other people's data (MR authors, reviewers): used only where an offer needs it, kept no longer
  than the offer.
- Art. 22: no decision with legal or similarly significant effect; every offer has a Why, every
  rule its evidence, and the reach policy is plain, tested code documented here.
- Retention and compaction (`proactiveStore.ts`, on each save and in the retention sweep), each
  also capped by `dataRetentionDays` (default 30), whichever is shorter:
  - action log: the last 30 days or 2,000 events, whichever is smaller;
  - offers in a final state (`declined`, `reported`, `expired`, `withdrawn`, `superseded`): after
    14 days compacted to an evidence record (`id`, group, scope key, answer, time; no summary, why,
    choices or reports), which learning's 30-day window reads; evidence records go at 30 days;
  - closed goals 30 days; done check-backs deleted at once.
  These bounds keep both files small (well under 1 MB), so a coalesced full-file save stays cheap.
- Access: the export includes `proactive.json`, `proactive-actions.json`, the rules and the routines.
- Erasure: new purge item `proactiveData` (in "Delete my data"); `purgeFor` offers it when a
  proactive consent is withdrawn; withdrawing `proactiveSlack` also offers to delete Regent's own
  posts from the last N days (`chat.delete`).
- Withdrawal: effective at once at each gated start site; a running turn finishes but cannot act;
  open offers become `withdrawn`.
- Security: both files mode 0600; the one new secret (the optional `read_api` token) encrypted with
  `CodeCipher` like Slack's and never logged or sent to a renderer; untrusted text fenced; no shell in
  proactive turns; CI writes only through `ci_job`; investigation sessions cannot commit or push.
- Docs: a new ADR (proactive consents, the act-only-after-yes gate and the turn guard), a section in
  `docs/reviews/gdpr-compliance-review.md`, a work-machine note in `docs/slack.md`.

## 10. Error handling

- `glab` failure or rate limit: the watcher backs off (60 s, then doubling to 10 min), marks the
  item `unknown`, and raises one `important` signal only if a goal due today depends on it.
- Regent turn fails or is killed: signals stay queued in memory and are re-offered on the next
  wake; `ResidentRecovery` already restarts Regent.
- Offer execution fails (session gone, job already retried): the offer is `reported` with the
  failure in GitLab's or Apiary's words; no automatic retry of a write.
- Slack down: the reach falls back to in-app and is retried on the next allowed post.
- Clock skew, sleep and wake: the clock re-checks at most every 5 min, like `ResidentClock`; a
  routine missed by more than 2 h is reported as missed, not run late.
- After a resume (`powerMonitor` `resume`, or a clock jump over 2 min), a 30 s settle pass runs
  before any signal goes out: overdue routines and check-backs fire once each in time order,
  never as a burst. Session signals measured on Apiary's own clock (`sessionStalled`,
  `sessionDied` for a child that died with the sleep) are re-derived from fresh state, not from the
  gap. Pipeline signals are not suppressed: GitLab kept running while the machine slept, so a job
  stuck then is really stuck. Each watched project gets one fresh poll, and only a change from
  before the sleep becomes a signal.
- `glabQueue` keeps at most 2 `glab` processes; a poll that would start while its project's last
  one is still running is skipped, not queued.
- A newer `proactive.json` version is backed up by `JsonStore` before the first write (ADR-0012).

## 11. Testing

- **Unit (pure)**: every cell of §4.3; presence derivation; quiet hours and off today; rate limit
  and batching; `anomalies.ts` with and without history; the offer state machine; learning
  thresholds and back-off; guard rails; `gate.ts`; the snapshot's absence of free text; the turn
  guard's decision table; `glabQueue` batching (one process per project per tick, never more than 2);
  the baseline TTL; compaction bounds; compare-and-set transitions (two answers, one execution);
  cap reservations under parallel calls; pre-flight supersession; the post-resume settle pass.
- **Integration** (real services, `fake-claude-chat.mjs`, a fake `glab`, `tests/fixtures/fakeSlack.ts`):
  a proactive turn's `send_to_session` refused without an approved offer; `ci_job` card in GitLab's
  words, executed only on yes; a Slack thread answer approves the right offer and the Apiary copy
  updates (and the reverse); consent withdrawal stops each feature and withdraws offers; export and
  purge include the new data; `mra signals` parsed.
- **Fixtures recorded from real GitLab output** (read-only): the dev/1.0.13 and paratoo/dev/1.0.13
  nightlies, the failed release-board run of 2026-12-12, a queued job's JSON for the stuck case.
- **Component and UI scenarios**: the three tabs, the settings panel, the consent dialog, every theme.
- **E2E** (fakes only): *morning triage* (a flake and a regression → brief → reply `1` → retry →
  result in thread); *stuck builds* (goal inferred → stuck job → urgent offer → reply → cancel).
- **verify-apiary**: a feature file and a drive.
- No test runs the real claude. Shadow mode on the work machine is the live trial.

## 12. Stages

All stages land on one release branch and ship as one version. The implementation plan orders
them for parallel subagent work; the dependency shape is:

| Stage | Contents | Depends on |
| --- | --- | --- |
| S0 Contracts | `src/shared/domain/proactive.ts`, settings schema entry (no migration), store skeleton (both files built in `app/containerPaths.ts`, listed in `tests/unit/architecture/persistedStores.test.ts`, with rows in `docs/environment.md` so `userDataDocumented.test.ts` passes), IPC contract entries and fakes | — |
| S1 Core | presence, policy, reach, offers (compare-and-set, reservations), gate, executor (pre-flight), `ci_job`, `gitlab_read`, turn guard and hook, Regent tool policy, `proactive` origin, the agents' token | S0 |
| S2 Watchers | sessions, `glabQueue`, baselines, pipelines + anomalies, clock with the post-resume settle pass, `mra signals` | S0 |
| S3 Brain | goals, snapshot, situation review, routines, Regent tools and prompt, investigation sessions | S0 (wires to S1, S2) |
| S4 Learning | action log, rule suggestion, back-off, history scan | S0 |
| S5 Screens | Slack desk piece and commands; Offers, Goals, Activity tabs; settings; consent dialog; markers; notifications | S0 (against fakes) |
| S6 Privacy and hardening | consents, purge, export, retention, ADR, docs, e2e, verify drive, `correct`, `trim-comments` | all |

## 13. Out of scope

Scout signals; a second machine owning proactive work; OS-level wake jobs; Slack interactive
buttons; Regent acting on approve, merge, push or GitLab posts.
