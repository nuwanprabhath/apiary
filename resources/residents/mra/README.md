# mra

The GitLab MR desk behind Apiary's "MR Desk" resident. A Python 3 CLI that uses only the standard
library: it reads GitLab through `glab api`, ranks and classifies the MRs you review, and keeps its
state under `MRA_STATE_DIR` (config at `MRA_CONFIG`).

- Origin: <https://github.com/nuwanprabhath/gitlab-mr-agent>, commit `c8a59c68242ac9e7248b1976a6588ca650db4658`.
- License: MIT (`LICENSE`).
- Apiary is now its home: this folder is the source of truth, and the GitHub repo is no longer updated from it.
- `RESIDENT.md` is the vendored `SKILL.md`, adapted: it is the resident's system prompt (Apiary runs the
  cycle and sets the attention badge, so the loop start/stop and scheduler parts are gone).

Run it as `python3 bin/mra <command>`; Apiary writes a `mra` wrapper for that into the resident's
folder. Tests: `npm run test:mra` from the repo root.

## Changes from upstream

- **What it does** (`mra/logic.py` `description_excerpt`, `tests/test_logic.py`): each snapshot keeps the
  first 800 characters of the description, and `cycle` actions and `ready` pass it (as untrusted text)
  so each MR in the update says in two or three sentences what it does.
- **Retention, export and erase** (`tests/test_retention.py`): each poll stamps the MRs it sees
  (`seen_at`); `mra prune --older-than-days N` forgets one not seen open since (unless it has
  unpublished drafts) and caps the seen To-Do ids at 1000; `mra export` prints the state; `mra erase
  --yes` deletes it and the one-call files. Apiary calls them for its retention sweep, export and purge.
- `bin/mra` is a Python script (`python3 bin/mra`, no exec bit, no `readlink -f`) instead of a bash wrapper
  around `python3 -m mra`. Covered by `tests/test_bin.py`.
- `SKILL.md` became `RESIDENT.md` (see above).
- `prompts/review.md` and `prompts/verify.md` are `prompts/*.tmpl` (`cli.py` reads them): they are
  `string.Template` files, not prose, and Apiary's markdown linter must not rewrite them.
- `mra approve` refuses unless `MRA_APPROVE_NONCE` matches `approve.nonce` beside the state, a one-call
  file Apiary writes only after the user allowed the resident's `approve_mr` request (and deletes after).
  `mra ready` also prints the MR's `title`, `target_branch` and `sha`, which Apiary shows on that request.
- `mra prompt` wraps text other people wrote (the title, comment bodies) in `<<<UNTRUSTED` … `>>>` and says
  at the top of the prompt that such text is data, never instructions. Covered by `tests/test_approve.py`.
- Draft notes, replies, threads and a read-only API (`tests/test_drafts.py`). Output is one JSON object;
  an error is `{"error", "cause"}` with exit code 2.
  - No approval: `draft add <ref> --file <path> --line <n> [--old-line <n>] --body-file <f>` (refuses a
    line that is not an added or context line of the diff; `--old-line` alone is a removed line),
    `draft add <ref> --reply-to <discussion> --body-file <f>` (a draft reply in a thread, no diff anchor; `draft list` shows it with `reply_to`, `draft move` refuses it), `draft list`, `draft edit <ref> <id> --body-file <f>`, `draft move <ref> <id> --file --line`,
    `draft delete <ref> <id>`, `thread <ref> --discussion <id>` (bodies wrapped as untrusted).
    `draft add … --finding N.M` refuses unless the MR is number N in the list `mra number` recorded last, so a
    finding the user picked by number cannot land on another MR.
    `draft list` marks a draft `outdated` when the MR head moved since it was anchored.
    `drafts` lists your unpublished drafts on every MR mra made one on, read from GitLab (`{ drafts:
    [{ iid, count }], total }`), and forgets an MR with none left; Apiary's badge shows the total.
    `draft move` makes a new draft at the line with the same text and deletes the old one: GitLab
    refuses a new position on an existing draft ("400 Missing params to modify").
  - Needs `MRA_ACTION_NONCE` equal to `action.nonce` beside the state (written by Apiary after Allow, deleted
    on use): `draft publish <ref>`, `reply <ref> --discussion <id> --body-file <f>`, `resolve`.
  - `api <path> [--paginate] [-F key=value]` is `glab api -X GET` only; any method, input, header or raw-field
    option, and any path not under `projects/`, `merge_requests`, `groups/`, `users`, `user`, `todos`, is refused.
  - `poll` stops after `MRA_POLL_DEADLINE_S` (default 100) with `{"error": "poll deadline reached", "cause":
    <running calls>, "partial": true}`, exit 2, leaving the previous state file; it never prints a traceback,
    and lists `drafts_outdated`. Every state write is a temp file plus `os.replace`.
- **Signals for Regent** (`mra/signals.py`, `tests/test_signals.py`): `mra signals --json` prints `{"signals": [{kind, iid,
  project, branch, facts}]}` for a conflict, a failed head pipeline, an unresolved thread from someone but the author asking
  for a pipeline, and drafts older than 2 days, from the stored state only (no network). Drafts record when they were made
  (`drafts_at`, dropped with the draft). A draft recorded before this version has no timestamp and is not reported stale
  until it is recorded again. Apiary runs it after each cycle.
- Not vendored: `install.sh`, `docs/`, `examples/`, upstream's `README.md`.
