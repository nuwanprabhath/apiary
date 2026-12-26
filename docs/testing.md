# The native-module ABI trap, and why it no longer bites

`better-sqlite3` and `node-pty` are native modules with compiled bindings, and Electron's Node ABI
used to differ from your system Node's — so the same `node_modules` could not serve both without
being rebuilt for whichever runtime last touched them. Running `npm test` (plain Node) after
`npm run test:e2e` (Electron) used to leave the modules in the wrong ABI for the next `npm start`,
and vice versa: a classic "works on my machine, fails in CI" trap, and the reason CLAUDE.md used to
carry a large warning table about which script rebuilt for which runtime.

As of better-sqlite3 13 and node-pty 1.1 (Electron 44), both ship prebuilt N-API binaries
(`node_modules/better-sqlite3/prebuilds/`, `node_modules/node-pty/prebuilds/`), and N-API is
ABI-stable across Node and Electron versions. Measured on a fresh `npm ci` with no rebuild: both
`require('better-sqlite3')` and `require('node-pty')` load correctly under plain Node and under
Electron (`ELECTRON_RUN_AS_NODE=1 electron -e "require(...)"`). None of the npm scripts run a
rebuild anymore — `npm start`, `npm test` and `npm run test:e2e` all work straight after install,
in any order, at the same time. This was TEST-1 in the 2026-09-26 review.

`rebuild:electron` and `rebuild:node` still exist as manual escape hatches (for a platform whose
prebuild is missing, or a future major version that drops N-API), but nothing calls them
automatically. If you ever see a native-module load error that looks like an ABI mismatch again,
check whether a dependency bump dropped N-API support before reaching for these.

See also [tests/CLAUDE.md](../tests/CLAUDE.md) for the current test layers and how to run a single
test in each, and root CLAUDE.md's "Commands" table for the day-to-day command list.

## Chosen checks on GitHub

`npm run test:ci -- <tests or suites>` runs them on GitHub's Linux machines instead of this one. Use it for
anything slow, for e2e (no window opens here), and to settle a failure a busy machine may have caused.

```sh
npm run test:ci                                                   # the definition of done, for this branch
npm run test:ci -- tests/unit/schedule tests/component/x.test.tsx # only these tests
npm run test:ci -- lint typecheck unit                            # whole suites
npm run test:ci -- all                                            # every suite, split over about ten machines
```

- It takes test files and folders, and the words `typecheck`, `lint`, `unit`, `integration`, `component`, `e2e`,
  `smoke`, `installers` (the Linux ones, built and thrown away), `done` and `all`. Each suite gets its own machine, and `done` one for each part of the Stop hook
  (`.claude/hooks/doneParts.mjs`).
- It sends the last commit, so commit first. It pushes a throwaway `ci/**` branch, waits, prints the end of each
  failed log, exits 1 on a failure and removes the branch. A machine needs about a minute to get ready.
- UI scenarios given by name (`npm run test:ci -- tests/component/ui/longText.ui.test.tsx`) also send their
  screenshots back; the last line says which folder they are in.
- `APIARY_BASE_REF` names the branch `done` compares with (`origin/main` by default).
- Tests for macOS only are skipped there: run those here. Tests that need a real agent or Docker are refused.
- What it runs is public, like the repository. It publishes nothing and never stands for `ci.yml`, which judges a release.

The command is `scripts/ci-tests.mjs`; the workflow is `.github/workflows/selected-tests.yml`.

## Provider checks

- `tests/e2e/providers.spec.ts` drives the built app against `fake-agy.mjs`: a Claude terminal beside an
  Antigravity chat, and a chat switched with an edited note. Run it with
  `npm run build && npx playwright test --config config/playwright/e2e.config.ts tests/e2e/providers.spec.ts --project=parallel --no-deps`.
- Every e2e launch writes the fake's path for each provider. `tests/e2e/providerPrograms.ts` checks the
  settings the launch wrote and the processes it started; a spec that starts a program that is not its fake
  fails at close, and `tests/unit/providers/providerPrograms.test.ts` proves the check fails on a wrong path.
- `npm run test:agy-compat` (`tests/agy-compat/`, opt-in, `APIARY_LIVE_AGY=1`): Apiary's readers against the
  installed `agy`: two short prompts, and one that cannot leave the machine, in a scratch folder. It skips,
  and starts nothing, without the variable. See [providers.md](architecture/providers.md#live-check-testsagy-compat).

## A UI scenario that hangs

`Stuck: <a wait> did not end in 30.0 s (<scenario>, <theme> at <width> px)` comes with a line on the page:

| It says | Meaning |
| --- | --- |
| a new frame within 2 s: no, and the browser answers Playwright | Chromium stopped drawing the page; its code still runs |
| a new frame: yes, for a stuck `sizing the window` or `moving the pointer` | the call to the browser was never answered |
| the browser does not answer Playwright, or the test server does not answer | look outside the page: the browser process, or Vitest |
| `Stuck: the page running <file> has run no code for 90 s`, then `look 1: ...` | an endless loop: the calls it is in, innermost first, with the lines of the code as served |
| the same, then `no code to pause`, and its renderer used CPU time | the browser's own work without end: layout or style |
| the same, and no renderer used CPU time | the page is frozen, or waits inside the browser |
| `Stuck: nothing began or ended in this run for 300 s` | a wait no test limit counts for; `being loaded`, or no file begun, is a test file that never arrived: see the requests without an answer, and whether the browser ever set the window's size |

On GitHub the definition of done prints each check as it runs and stops one after 15 minutes
(`.claude/hooks/runCheck.mjs`).

## Test time

Measured with `.claude/skills/prune-tests/measure.mjs` on an M-series Mac (4 performance and 6
efficiency cores), one layer at a time. 1.59.6 against 1.59.9 (no app change in between):

| Layer | 1.59.6 | 1.59.9 | What changed |
| --- | ---: | ---: | --- |
| unit | 8 s | 9 s | nothing |
| integration | 294 s | 103 s | parallel on half the cores; each contract run split in two files; the remote run leaves out the 7 areas it only repeated |
| component | 138 s | 105 s | UI scenarios take screenshots only for `npm run ui:review` or a failing state; two duplicate files merged |
| e2e | 291 s | 256–321 s | the stand-in `claude` takes the alternate screen (composer tests 29 s → 10 s); two paging tests moved to component tests |

Coverage did not drop (node 86.21% lines; component 77.81% → 77.88%). The e2e wall time moved
with the machine's load more than with the suite: its tests' summed time went 992 s, 955 s and
1115 s on three runs of near-identical code, with an antivirus scanning every file the tests wrote.

On GitHub's machines (`measure.mjs --runs`, the mean of two runs of each commit), before and after the pruning
of 2.1.0; no test was removed:

| Suite | Before | After | What changed |
| --- | ---: | ---: | --- |
| integration | 232 s | 117 s | a worker for each of the four cores, not half; delays of the app's own that no assertion is about are cut |
| component, slowest of 5 machines | 215 s | 143 s | files dealt by what they cost; four workers, not three |
| component, all 5 machines | 797 s | 602 s | the same, and the UI audit measures each control once (223 s → 70 s of it) |
| e2e, all 3 machines | 352 s | 341 s | nothing; three workers instead of two won nothing either |

On a Mac the conformance suite of one agent went from 56 s to 27 s: its stand-ins are links to one script, and macOS
no longer looks over a new file for each test.

## Library-scale benchmark

`node scripts/bench/libraryScale.mjs [label]` (`--sessions N`, or `APIARY_BENCH_SESSIONS`; default
5,000) writes a synthetic library under a temp folder (N sessions in N/20 folders: 95% of 50 to 500
lines, 4% of 5,000, 1% of 50,000, from `tests/fixtures/makeSession.ts`), builds the real session
services around it with `tests/fixtures/buildService.ts`, and times five runs each of a first full
pass, an unchanged full pass, a scoped pass after one appended line, `tree()` (and its JSON size),
an unchanged search-index pass, a search-index pass after a line appended to a 50,000-line session,
and the newest and a middle transcript page of that session. It bundles
`tests/fixtures/bench/library.ts` with esbuild and runs it under plain Node, with `electron` as an
inert stand-in. Results go to `bench-results/library-<label>/summary.json` (median and worst in ms);
a performance change quotes the before and after.
