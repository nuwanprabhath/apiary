# Testing

Read with root CLAUDE.md; this is the full version of its "Which layer" summary and the single-test
commands in its "Commands" table. Native modules: [docs/testing.md](../docs/testing.md).

Four layers (unit, integration, component, e2e), a contract spec shared by two of them and the
architecture tests. A test goes in the cheapest one that can prove what it claims:

- **Unit** (`npm run test:unit`, part of `npm test`, Vitest in Node): pure logic, fully mocked or
  filesystem-only — no real git or pty subprocess, no native module. `tests/unit/purity.test.ts`
  guards the unit/integration split.
- **Integration** (`npm run test:integration`, part of `npm test`): drives a real git or pty
  subprocess, or loads a native module (`better-sqlite3`, `node-pty`). Runs on half the cores
  of a Mac and all four of GitHub's machines (`maxWorkers`), with a 20 s test timeout (a login shell alone took 4 s under load, so a
  new test needs no `, 20000` of its own) and `expect.poll` waiting up to 5 s: on every core the subprocesses
  contended until real git work overran its timeouts, and one at a time it took 294 s by 1.59 (110 s
  now). The contract runs build a real world per clause, so each is split in two files (`part` in
  `tests/contract/bridgeContract.ts`) that run on separate workers.
  Unit and integration runs put every temp folder under one root per run, removed when the run
  ends (`tests/fixtures/tmpRoot.ts`), so a test that forgets to clean up leaves nothing behind.
- **Conformance** (`npm test -- tests/conformance`, part of `npm test`): the same cases for every agent, each
  over the real container and a stand-in program. Behaviour every agent must have goes in a case here, never in a
  test of one agent. How it works: [providers.md](../docs/architecture/providers.md#one-suite-for-every-agent).
- **Component** (`npm run test:component`, Vitest browser mode): the whole renderer, mounted as
  `main.tsx` mounts it, in real Chromium with the app's stylesheet, against
  `tests/component/fakeApiary.ts` — an in-memory `ApiaryApi` that models the e2e fixture's four
  sessions and records every call. Real layout and real pointer events (`helpers.ts` has a real
  mouse via a server-side Playwright command), so geometry checks belong here too. About 390 tests.
  A render-count assertion uses `renderTracker.ts` (a React commit counter, inert until used); a
  primitive from `ui/` is mounted alone with `mountUi.tsx`; `renderApp(opts, arrange?)` runs
  `arrange(fake)` before the app mounts, so a test can slow a read at that moment.
  - The fake is typed as `ApiaryApi`: a new IPC call it does not implement is a type error. When
    main starts emitting an event after a call (`treeChanged` after a rename, say), the fake must
    do the same or component tests will pass against behaviour the app does not have.
  - The fake is a model of main, one file per area in `tests/component/fake/` (git, pets, chat,
    themes, update, tabs, settings with plugins and search, sessions), and the contract below checks
    it. Two things hold for every call by construction: a call whose arguments the contract's own
    guard refuses is refused (an invoke rejects, a send is dropped), and what crosses (arguments,
    results, event payloads) is a `structuredClone`, so a component cannot lean on sharing an object
    with the fake's state. A test arranges the world through `renderApp(options)` or `fake.state`;
    a project that is not a repository says `notRepo`, a branch that tracks an upstream is listed in
    `upstream`.
  - Every test runs as a Mac (`setup.ts`), wherever it runs, so a test reads the same on the Mac and
    on Linux CI; a test about another system calls `asLinux()` from `tests/component/platform.ts`.
    The renderer asks which system it is on only through `src/renderer/ui/platform.ts`
    (`platform-via-ui`).
  - `expect.element` on an element not there yet used to overflow the stack printing the whole
    page; `config/vitest/component.config.ts` sets `DEBUG_PRINT_LIMIT=0` and a 5 s poll for that.
- **UI scenarios** (`tests/component/ui/*.ui.test.tsx`, part of the component run): each opens a state
  of the app and calls `reviewUi`, which runs the UI audit (`tests/component/ui/audit.ts`: clipped, cut-off or
  overlapping elements, see-through popups, unstyled controls, low contrast) at several widths and
  themes. `npm run ui:review` saves a screenshot of every state to `ui-review/shots/` (a plain run
  saves only a failing state's, since screenshots were a third of the time) and writes them all to
  `ui-review/index.html`. Defects that predate the audit are in `tests/component/ui/knownDefects.allow.json`, which
  only shrinks. See `.claude/skills/ui-review/SKILL.md`.
  - Each wait of `reviewUi` ends at a limit (`bounded`, `tests/component/ui/pageWait.ts`) with
    `Stuck: <the wait>`, the theme, the width and what the page and the browser say of themselves. The
    page's later scenarios then fail in seconds, unless it works again. A page that runs no code at all
    is closed from Node (`tests/component/pageWatch.ts`), which names its file and
    the calls it is in (`tests/component/pageStack.ts`). A run in which nothing begins or ends for
    5 minutes, such as on a test file that never loads, is ended by `tests/component/runWatch.ts`.
- **Contract** (`tests/contract/bridgeContract.ts`, no layer of its own): one behavioural spec of
  `window.apiary`, run twice — against `fakeApiary` (`component/contract.test.tsx`) and against the
  real preload plus the real main handlers over an in-process loopback: temp dirs, real git (a
  repository with a worktree and a bare `origin`) and the real services (`integration/contract.test.ts`,
  so it is part of `npm test`). It is what keeps the fake honest: when you change what a call does or
  which event follows it, change the clause, and both sides must pass.
  - The clauses are in `tests/contract/clauses/`, one file per area. `world.ts` is what both sides
    are configured with (the window and its rectangle, two plugins, the update feed); `support.ts`
    has the harness types and `heard`, which records every event the bridge delivers
    (`ctx.heard.count('treeChanged')`). A clause speaks in ids, titles, branch names and counts,
    never absolute paths: a folder is passed back from `bridge.folders`, never looked into.
  - The loopback never reaches the user's `claude`, the network or the OS: chats and new sessions run
    `tests/fixtures/fake-claude-chat.mjs`, the one-shot calls (a pet, a theme) run a script of canned
    replies, the update feed is the fixture backend, and the folder picker, the pet file dialogs and
    the clipboard answer from the harness. What a call cannot cause in it (a teammate's push, a
    commit made in a terminal) is `bridge.outside`.
  - Remote access runs on the app's own factories: the work machine's side from
    `createRemoteServing`, the home side from `createRemoteConnecting` over
    `loopbackConnectingOutside` (`integration/support/remoteHome.ts`: no ssh, no `tailscale`, canned
    probes and hosts from `REMOTE_WORLD` in `contract/world.ts`). So a clause can connect, be refused,
    enter a pairing code and hear `remoteHostsChanged`, on both sides. Wire a new remote piece in
    the factory, never in the loopback, or the app's wiring goes untested again.
  - `tests/unit/architecture/contractCoverage.test.ts` fails for a channel no clause exercises, unless
    `contractCoverage.allow.json` exempts it with the reason it cannot run in the loopback (a native
    menu, window chrome, quit time, the GPU, a running claude TUI). It carries no debt, and it does
    not exempt an event the fake emits. A new call starts with a failing clause from
    `npm run new -- ipc <name>`. Shared fixture data lives in `tests/fixtures/standard.ts` (the
    four standard sessions) and git repo builders in `tests/fixtures/gitRepo.ts`; do not hand-roll
    `git init` in a test.
- **Damaged transcripts** (`tests/fixtures/jsonlCorpus.ts`, `tests/unit/jsonlCorpus.<reader>.test.ts`):
  `corpus(dir)` writes 14 damaged `.jsonl` cases (BOM, CRLF, a 5 MB line, a character split across
  64 KB, …) and says what a correct reader finds. One test file per reader runs every case; a case a
  reader gets wrong today is in its `KNOWN` list under `it.fails`, naming the task that fixes it,
  which must then delete the entry. A new reader adds a file; a new damage class adds a case.
- **Architecture** (`tests/unit/architecture/`, part of `npm run test:unit` and of `npm run lint` as `lint:guards`): fitness functions
  over the source, each with a shrink-only allowlist (`<name>.allow.json`) next to it (a reason on every entry, and
  an entry that matches nothing fails). They cover the `apiary/*` rules themselves
  (`tests/unit/architecture/sanctionedRules.test.ts`), IPC guards and coverage (`looseGuards`, `pathArgs`, `contractCoverage`), the
  composition root (`appServiceDelegates`, `tests/unit/architecture/persistedStores.test.ts`), renderer safety (`errorBoundaries`)
  and repo hygiene (`duplicateSymbols`, `dependencyPlacement`, `cssKeyframes`, `noControlBytes`).
  A failure names the file and the fix; never add to an allowlist to pass. See the "Guard layer"
  section of root `CLAUDE.md`.
- **Generators** (`tests/unit/newGenerator.test.ts`): runs `scripts/new.mjs` into a temp copy of the
  files it edits, so the anchors it relies on cannot drift unnoticed.
- **End-to-end** (`npm run test:e2e`, Playwright + Electron): only what needs the real app —
  processes and ptys, several windows, a relaunch, real git, the watcher, native menus. Every spec
  keeps at least one test proving its feature's real wiring. `npm run test:e2e` always runs
  `npm run build` first (see "Running a single spec" below).
  - Two Playwright projects (`config/playwright/e2e.config.ts`): `parallel` (4 workers, 2 on CI) runs
    everything except tests tagged `@serial`; `serial` (the OS clipboard, window focus, or a
    measurement of timing — things that cannot share the machine) runs afterwards, one at a time,
    and *depends on* `parallel`, so a parallel-project failure skips it.
  - The suite's size is a budget (`tests/e2e/budget.json`, counted by
    `tests/unit/architecture/e2eBudget.test.ts`): a new e2e test moves or removes one, or the
    maintainer raises the budget. Prefer a component test; the `prune-tests` skill finds e2e tests
    that only drive the renderer.
  - `@smoke` marks a one-minute run through the main paths (`npm run test:e2e:smoke`), for a
    quick local look. CI runs the whole suite: on Linux for every push and pull request, on macOS
    too for `main` and `release/**` (`mac.yml`), and on both nightly (`nightly-e2e.yml`).
  - `Harness.close()` closes the *current* app (a relaunch replaces `h.app`) and makes sure the
    process has exited, killing and reporting it by test name if not. Closing the first app
    instead once left every relaunched instance running — 26 at once in a full run.
  - No fixed waits: wait on a condition, or use `expectStays(check, ms, what)` to prove something
    does *not* happen. The only `waitForTimeout`s left measure a rate over a window.
  - The same in Vitest: `vi.waitFor` / `expect.poll` for a condition, `nextFrames(n)` and
    `settled(read)` (`tests/component/helpers.ts`) to let React commit or a layout settle, and
    `stays(check, ms, what)` (`tests/fixtures/stays.ts`, the one file `no-test-sleep` allows) to
    prove nothing happens; a fake clock where the test measures time itself.
  - A state a test must observe never ends on a wall-clock timer in a fixture or fake: hold it until
    the test releases it (the "held" background task in `tests/fixtures/fake-claude-chat.mjs` and
    `tests/component/fake/chat.ts`, `residentHeld` in `tests/component/fake/residents.ts`). A loaded
    machine misses a 1.5 s window. Likewise a hover or idle delay in the app runs on a fake clock
    (`paneLayouts.test.tsx`), and a rect is read only after the layout has moved (`statusBarSize`).
  - Never write test output to a fixed path; `test.info().outputPath()` lands in `test-results/`.

## Running a single spec

- Unit: `npm test -- tests/unit/x.test.ts` (or `npm run test:unit -- tests/unit/x.test.ts`).
- Integration: `npm run test:integration -- tests/integration/x.test.ts`.
- Component: `npm run test:component -- tests/component/x.test.tsx`.
- E2E: **build first, then run Playwright directly with `--no-deps`.** `npm run test:e2e -- <file>`
  passes `<file>` to Playwright, but Playwright ignores path filters on a project's *dependencies* —
  since `serial` depends on `parallel`, `npm run test:e2e -- tests/e2e/x.spec.ts` still runs the
  **entire** `parallel` project first (as the dependency), then your one test in `serial` if it
  matched, which is not a fast inner loop. Instead:

  ```sh
  npm run build
  npx playwright test --config config/playwright/e2e.config.ts tests/e2e/x.spec.ts --project=parallel --no-deps
  # add -g "test title" to narrow further; run `npm run build` first so `out/` is fresh
  # (docs/testing.md).
  ```

  A test tagged `@serial` needs `--project=serial --no-deps` instead, and runs alone regardless.

## Opt-in suites (spend real resources — never run these by default)

- `APIARY_LIVE_CLAUDE=1 npm run test:e2e -- tests/e2e/live/` — drives a real `claude --model haiku`
  through the built app. Spends real API tokens. See
  [docs/architecture/session-following.md](../docs/architecture/session-following.md).
- `npm run test:resident-live` (`config/vitest/resident-live.config.ts`, sets `APIARY_LIVE_CLAUDE=1`) — a
  `ResidentChat` on the real `claude --model claude-haiku-5-5` runs a `run_in_background` sleep and a background Agent subagent (the MR desk's review path), and
  must keep the answer claude writes on its own when it ends. Spends real tokens.
- `npm run test:claude-compat` (`config/vitest/claude-compat.config.ts`, sets `APIARY_LIVE_CLAUDE=1`) — Apiary's
  readers against what the installed `claude` writes and draws today (`tests/claude-compat/`): a
  foreground `web-fetch` agent (never listed as a background task), a background shell and agent, a
  paste from the chat box into an idle and a busy terminal (read as sent, its queued copy cleared), the
  model a reply ran on. It drives the terminal program over node-pty and `claude -p`, on Haiku, in temp
  folders whose session files it deletes. On success `scripts/claude-compat.mjs record` writes the
  version to `tests/claude-compat/verified.json`; `npm run release -- --check` fails while the installed
  Claude Code is another version. Recorded fixtures cannot see a format Claude Code changes: 2.1.340
  and 2.1.341 changed three under Apiary with every other test passing.
- `APIARY_BENCH=1 npm run test:e2e -- tests/e2e/bench/` (`APIARY_BENCH_GPU=off` for software
  compositing) — measures theme performance. See
  [src/shared/theme/CLAUDE.md](../src/shared/theme/CLAUDE.md).
- `npm run test:budget` (`tests/e2e/bench/resourceBudget.spec.ts`, sets `APIARY_BUDGET=1`): main's memory
  and CPU against budgets on a library written for the run (a 600 MB transcript, over V8's string
  limit, one of 250 MB, 200 small ones, an old pasted image): peak resident memory over the whole run
  (the kernel's high-water mark, so a spike between samples counts), heap after a GC, idle CPU,
  renderer memory, and that the image is kept. `nightly-budget.yml` runs it on Linux every night and
  files a `nightly-budget` issue, which holds back a release tag. Writes 850 MB; about 2 minutes.
- `npm run bench:load` (`APIARY_BENCH_*` settings in the header of `tests/e2e/bench/loadPerf.spec.ts`) —
  N chat sessions in M windows (default 6 in 2, glass theme) while a message box is typed into:
  CPU and memory of every process (`app.getAppMetrics()` plus `ps` or `/proc` for `claude` and
  shells), main's event-loop delay, IPC per channel, frame times and key-to-paint latency, with
  optional CPU profiles and a Chromium trace. Real `claude --model haiku` by default (spends tokens);
  `APIARY_BENCH_CLAUDE=record` also records each session, and `replay` plays recordings back with no
  tokens or login (`tests/fixtures/bench/`). Results go to `bench-results/<label>/` (gitignored);
  `npm run bench:report -- --out <dir> <run dir>...` compares runs as a table and SVG charts.
  Findings: [docs/perf/2026-10-17-load-benchmark.md](../docs/perf/2026-10-17-load-benchmark.md).
- `npm run test:packaged` — packages the app with `electron-builder --dir` (host platform, no
  installers, no publishing) and runs `tests/packaged/` (its own `config/playwright/packaged.config.ts`)
  against the packaged binary: window, sidebar sessions, a shell that echoes (node-pty from the asar
  unpack), clean quit. `APIARY_E2E_EXECUTABLE` makes the e2e harness launch that binary. On macOS
  it skips unless `codesign --verify --deep --strict` passes. `-- --skip-pack` reuses `release/`.
- `npm run test:remote` — the remote-access test bed (`tests/remote/`, `config/vitest/remote.config.ts`):
  an `ubuntu:24.04` container (sshd, Node 22, xvfb, the built app) that the Mac reaches over real
  SSH on `127.0.0.1`. Needs Docker; the first run builds the image (minutes, `npm ci` included),
  later runs reuse its layers. `harness.ts` makes a throwaway client key, a pinned host key and an ssh
  config (`Host apiary-test`); `swapHostKey()` is the man-in-the-middle case. Cases: connect, MITM
  refused with no command run, an unauthorized key refused, Unix-socket forwarding, the app booting
  under xvfb. The remote-server cases relaunch the app with `remoteAccess` on: the socket appears with mode 0600, and a hello sent through the forwarded socket gets a welcome. Without
  `APIARY_REMOTE_E2E=1` (the script sets it) the suite skips with a message.
  The "whole flow" cases make this Mac's built app (`npm run build` first; `homeApp.ts` mirrors
  `launchApiary`, headless, its own fixture home, `APIARY_SSH_CONFIG` = the bed's config) the home
  machine and the container's app the work machine: `remoteConnect('apiary-test')` opens a window
  with `remote=`; its sidebar shows the container's "hello remote" session and its transcript; the
  shell prints `REMOTE_42` and the container's host name; stopping the work app sends `remoteStatus`
  disconnected (asserted by a listener in the page) and closing the window leaves no home ssh; then the
  refusals: remote access off, an unknown host, a swapped host key (no "connection opened" in the work log).
- `npm run test:remote:tailnet` — the same bed joined to a real tailnet (`tests/remote/tailnet.test.ts`,
  helpers in `tailnet.ts`). Needs Tailscale running and signed in on this Mac. The container joins
  as an ephemeral node (userspace `tailscaled`, state in memory) with `TS_AUTHKEY` from the
  environment or the repo's `.env` (gitignored and dockerignored; use an **untagged** key, so the
  node is yours and your tailnet's SSH rules for your own devices apply), or, with no key, by
  signing in at the link it prints. The key goes into the container on stdin and is deleted there
  once used. Cases: this Mac sees the peer; then over the container's sshd on the tailnet address
  and again over Tailscale SSH (`tailscale set --ssh`): a connect by MagicDNS name, a Unix-socket
  round-trip, and Apiary listing the host as a Tailscale one, connecting and reading the work
  machine's session. The node logs out when the suite ends.
- `npm run test:windows`: window placement for real (`tests/windows/`, `config/vitest/windows.config.ts`).
  - The bed is an `ubuntu:26.04` container running GNOME's compositor as Ubuntu does: mutter,
    headless, as a Wayland session with two 1920x1080 virtual monitors and XWayland
    (`tests/windows/docker/desktop.sh`). wmctrl and xdotool move windows, xwininfo measures them
    (wmctrl doubles a Static-gravity window's position under mutter). Run it with `docker run --init`,
    or killed apps stay as zombies.
  - The case: the built app's two windows are put on different monitors by the window manager, one
    of them maximised. The app is stopped and started again, and each must come back on its monitor,
    at its size, maximised if it was.
  - Without `APIARY_WINDOWS_E2E=1` (the script sets it) the suite skips.
- `npm run test:autocontinue`: auto continue across a quit and a reboot (`tests/autocontinue/`,
  `config/vitest/autocontinue.config.ts`). An `ubuntu:26.04` container with systemd as pid 1 and `dev`
  lingering, this checkout's .deb installed, `providers.claude.binary` set to the fake (`fake-claude`, which
  records each message). The fake's `/limit` writes the limit line; Apiary arms an enabled user
  timer; Apiary is killed and the container restarted; the timer sends "continue" with Apiary
  closed. It removes its container, its image and anything carrying its label after. Without
  `APIARY_AUTOCONTINUE_E2E=1` (the script sets it) the suite skips.
- `scripts/capture-activity-fixtures.mjs` — records new activity-classifier fixtures against a real
  `claude --model haiku`. Never run in CI. See
  [docs/architecture/activity.md](../docs/architecture/activity.md).
- `APIARY_HEADED=1 npm run test:e2e` — runs e2e with visible windows instead of off-screen, for
  watching a spec run.

- `scripts/capture-typed-input-fixtures.mjs` — records Claude Code screens with text typed in its
  input box (`tests/fixtures/typed-input/`) for `tests/unit/typedInput.test.ts`. Real
  `claude --model haiku`; never run in CI.

## Troubleshooting

If a Playwright launch dies with `Process failed to launch` and `electron does not provide an
export named 'BrowserWindow'`, see [docs/debugging.md](../docs/debugging.md) —
`ELECTRON_RUN_AS_NODE` is almost always the cause.
