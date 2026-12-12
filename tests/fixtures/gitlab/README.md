# GitLab fixtures

Read-only recordings from `ternandsparrow/paratoo-fdcp` (project 20904682), used by the proactive
pipeline tests. Personal data was stripped: users are `user-N`, and emails, commit messages, runner
descriptions, IPs and web URLs are `redacted`. Ids, statuses, timestamps, durations, tags and stages
are as recorded.

Recorded:

- `schedule-dev-1.0.13.json`: `pipeline_schedules/:id/pipelines?per_page=3&sort=desc`
- `nightly-dev-1.0.13.json`, `nightly-dev-1.0.13-jobs.json`: the nightly pipeline 3181677892 and its 63 jobs
- `release-board-failed.json`, `release-board-failed-jobs.json`: pipeline 3188134984 (failed) and its jobs
- `runners-online.json`: `projects/:id/runners?status=online`
- `graphql-pipelines.json`: the batched `pN: pipeline(id: …)` query (`pipelinesQuery` in `glabQueries.ts`)

Derived (no live stuck job exists to record):

- `stuck.json`: a copy of `release-board-failed.json` with `status: "running"` and `finished_at: null`
- `stuck-jobs.json`: the first job of `nightly-dev-1.0.13-jobs.json` with `status: "pending"`,
  `started_at: null`, `finished_at: null`, `queued_duration: 3500` and `tag_list: ["offline-runner"]`
