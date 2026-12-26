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

## Provider checks

- `tests/e2e/providers.spec.ts` drives the built app against `fake-agy.mjs`: a Claude terminal beside an
  Antigravity chat, and a chat switched with an edited note. Run it with
  `npm run build && npx playwright test tests/e2e/providers.spec.ts --project=parallel --no-deps`.
- Every e2e launch writes the fake's path for each provider. `tests/e2e/providerPrograms.ts` checks the
  settings the launch wrote and the processes it started; a spec that starts a program that is not its fake
  fails at close, and `tests/unit/providers/providerPrograms.test.ts` proves the check fails on a wrong path.
- `npm run test:agy-compat` (`tests/agy-compat/`, opt-in, `APIARY_LIVE_AGY=1`): Apiary's readers against the
  installed `agy`, two short prompts in a scratch folder. It skips, and starts nothing, without the
  variable. See [providers.md](architecture/providers.md#live-check-testsagy-compat).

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
