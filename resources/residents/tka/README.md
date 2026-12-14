# tka

The GitLab ticket desk behind Apiary's "Scout" resident. A Python 3 CLI that uses only the standard
library: it reads GitLab through `glab api` (GET only), ranks the tickets worth picking up next, and
highlights new comments on the tickets you take part in. State lives under `TKA_STATE_DIR`, config at
`TKA_CONFIG`.

- Origin: <https://github.com/nuwanprabhath/gitlab-ticket-agent>, commit `4e1622e336f916b7176e6786a746c6da249d59f4`.
- License: MIT (`LICENSE`).
- Apiary is now its home: this folder is the source of truth.
- `RESIDENT.md` is the resident's system prompt (Apiary runs the cycle and the badge).

Run it as `python3 bin/tka <command>`; Apiary writes a `tka` wrapper for that into the resident's
folder, and the subagents in `agents/` into its `.claude/agents/`. Tests: `npm run test:tka` from the
repo root.

## Changes from upstream

- `bin/tka` is a Python script (`python3 bin/tka`, no exec bit, no `readlink -f`) instead of a bash wrapper.
- `SKILL.md` and `install.sh` are gone; `RESIDENT.md` is the only prompt.
- **Updates for you** (`tka/updates.py`, `tests/test_updates.py`): a ticket is watched when it is assigned
  to you, you filed it, you commented on it in the last `watch_lookback_days`, or GitLab has a pending
  To-Do for it (a mention). Every new comment by someone else on a watched ticket is an update; the
  `tka-updates` subagent (`prompts/updates.md`) sorts it into important, fyi or noise. Important and
  unsorted ones stay highlighted (`tka highlights`, `tka highlights --pending` for Apiary's badge) until
  you reply on the ticket, it closes, or `tka seen N` / `tka seen --all`. The digest's "Needs you" became
  "For you", listing these instead of every comment on assigned tickets.
- **Progress** (`tka/progress.py`, `tests/test_progress.py`): reading tickets and the subagent stages
  write `<state>/progress.json` (label, done, total, start, last update, how long until it counts as
  stale), which Apiary's badge shows as a count and a time left.
- **Retention, export and erase** (`tka/retention.py`, `tests/test_retention.py`): `tka prune
  [--older-than-days N]` (also after every daily sweep, `retention_days`, default 30; an open
  ticket's comments stay while it is open), `tka export`,
  `tka data` and `tka erase --yes`; Apiary calls them for its retention sweep, export and purge.
- **The store's migrations take a file lock**: two tka processes opening a new store at once both
  created the tables, and one crashed (`tests/test_store.py`).
- **Batch hand-outs say why they stop and take a lock** (`tka/judge.py`, `tests/test_judge.py`): an
  empty answer has a `reason` (`done` or `budget`), the `backlog` left and a `note`; `remaining` is
  what the current budget still allows. Calls made side by side handed out the same tickets.
- **A batch's hand-out time is in its meta** (`at`, `judge.handed_out_at`): pending batches and batch
  pruning read it instead of the file's mtime, which comes from the filesystem's clock. Under a faked
  clock every batch looked expired, in-flight tickets stopped counting against the budget, and a test
  looped forever (the nightly clock run).
- **Judging pauses on weekly usage** (`config.weekly_usage`, `judge.usage_pause`): Apiary writes
  `usage.json` beside the config before each cycle (the Claude weekly usage it knows); at or above
  `pause_judging_at_weekly_percent` the judge and check stages hand out nothing (`reason: usage`).
- **Numbered listings** (`tka/numbering.py`, `tests/test_numbering.py`): `update`, `list` and
  `highlights` number sections and items (`**2.1**`), and every ticket argument accepts such a number,
  resolved against the listing shown last.
- **The assigned check has 5 minutes of slack** (`due.CHECK_SLACK`, `tests/test_due.py`): an hourly
  cycle fired a moment before a full hour had passed since the last sync, found nothing due, and so
  syncs (and judging, whose budget refills per sync) ran every 2 hours.

---

- **Tickets only** (`tka/report.py`, `tests/test_report.py`): an update no longer lists the user's branches tied to
  no ticket ("Unlinked branches"), and a new one is not a change; `tka link-wip` still ties one.

## Upstream README (gitlab-ticket-agent)

A GitLab ticket desk for [Claude Code](https://claude.com/claude-code).

On a busy project there are far more open tickets than anyone can work on,
and picking the next one well takes reading. Is it specific enough to start?
Is someone still waiting on an answer? Is this old bug still real? Did I
already start it on a branch somewhere and drop it? This tool does that
reading and keeps a ranked list of tickets worth picking up next, with the
reason for each position. You talk to it in chat to question and adjust the
list.

It only reads and recommends. It never writes to GitLab and never starts work.

## What you get

Every few hours during your working day, and once each morning, an update in
your Claude Code chat with only what changed:

1. **Needs you**: new comments on your assigned tickets and new assignments.
2. **Top picks**: the best tickets to start next, assigned to you or not, each
   with why it ranks there and, when it moved, what moved it.
3. **Data-loss bugs**: recent ones, or older ones confirmed against the
   current code.
4. **Dropped work**: tickets you started (branches, worktrees, draft or closed
   MRs) and stopped touching, plus branches it can't tie to a ticket.
5. **Newly pickable**: tickets whose clarification or block cleared.
6. **Stale tickets assigned to others** that look important.
7. **Needs clarification**, each with the open question and who it waits on.
8. **Old data-loss bugs to check first**, and **probably fixed** ones.

## How it ranks

Tiers come first, in this order: data-loss bugs, your dropped work, ready
tickets, then the lists. Inside the ready tier, a score with fixed weights
(`tka/constants.py`):

| Factor | Points |
| --- | --- |
| Labelled for the current release | 25 |
| Weight (as priority) | up to 20 (weight / 100 × 20) |
| Filed by a lead | 10 |
| Stakeholder label | 10 |
| Active this week / this month | 8 / 4 |
| Next release | 8 |
| Small / medium | 6 / 2 |
| Assigned to you | 5 |
| A "someday" release label | −10 |

Time-based factors move in coarse steps, so the order doesn't drift daily.
Tickets that are done, in progress, blocked, waiting on clarification, have a
recently active MR, or that you dismissed or snoozed, stay out of the picks.

## How it works

- **`tka`** is a Python 3 CLI, standard library only. It reads GitLab through
  `glab api` (GET only, using your existing `glab auth`) and your repositories
  through read-only `git`. It keeps facts in SQLite at
  `~/.local/state/gitlab-ticket-agent/tka.db`.
- **Judging** is done by Claude subagents in batches. A ticket is read once
  and its judgment (type, readiness, open questions, size, data-loss risk,
  importance) is stored against a hash of its real content: description,
  labels, state, assignees and people's comments. It is judged again only
  when that changes. Old bugs that matter get a second, read-only look at
  the code to say whether they still apply.
- **`RESIDENT.md`** tells Claude how to run a cycle and answer you inside Apiary.

It is a sibling of
[gitlab-mr-agent](https://github.com/nuwanprabhath/gitlab-mr-agent), which
does the same for merge requests you review.

## Config

`~/.config/gitlab-ticket-agent/config.json` (or `$TKA_CONFIG`). Only
`project` and `repo_paths` are required. See `config.example.json` and the
fuller `examples/example.json`.

| Key | Meaning |
| --- | --- |
| `project`, `gitlab_host` | GitLab project path and host |
| `repo_paths` | Local clones to scan for your work in progress |
| `user_emails` | Git author emails that are you (default: each repo's `user.email`) |
| `lead_usernames`, `stakeholder_labels` | Who and what signals someone is waiting |
| `blocked_labels`, `clarification_labels`, `in_progress_labels`, `done_labels` | Label names for workflow states |
| `type_labels` | Label → ticket type |
| `branch_issue_regex`, `commit_issue_regex` | How branch names and commit subjects name a ticket |
| `target_branch_regex` | Branches that count as "merged" |
| `current_release`, `release_label_regex`, `release_branch_regex`, `release_active_days`, `someday_labels` | Release priority |
| `live_branches` | Refs an old bug is checked against |
| `weight_means` | `priority` (default) or `effort` |
| `dropped_after_days`, `stale_assignee_days`, `fresh_bug_days`, `wip_lookback_days`, `wip_exclude_paths` | Age thresholds and scan scope |
| `sweep_at`, `assigned_check_hours`, `active_hours` | Cadence |
| `judge_model`, `deep_judge_model`, `judge_batch_size`, `max_judgments_per_sweep`, `max_judgments_per_cycle`, `max_code_checks_per_sweep` | Judging cost |
| `top_n` | How many picks an update shows |

## Things to say

| Say | What happens |
| --- | --- |
| start / stop the ticket loop | schedule or cancel the hourly cycle |
| check my tickets | one cycle now |
| what should I pick up / only fixes / small ones / unassigned only | ranked list, filtered |
| why is #A above #B | the tiers or score terms side by side |
| tell me about #N | everything known about it |
| not interested in #N / snooze #N for two weeks | hide it (dismissed tickets come back once if they change) |
| that branch is for #N | tie an unlinked branch to a ticket |
| re-judge #N | forget its judgment |

## CLI

```text
tka poll [--force]                 what is due now (JSON)
tka sync assigned|sweep            fetch from GitLab and git
tka judge-batch [--stage check]    prepare a batch for a subagent
tka record [--stage check] ID      store a batch's verdicts
tka update [--baseline]            the digest (markdown)
tka list [--type T] [--pool P] [--size S] [--tier X] [--limit N]
tka show N | tka why A B
tka dismiss N [reason] | tka undismiss N | tka snooze N --days D
tka link-wip BRANCH N | tka rejudge N
tka schedule                       the cron line for the loop
```

Tests: `python3 -m unittest discover -s tests -v`.

## License

MIT
