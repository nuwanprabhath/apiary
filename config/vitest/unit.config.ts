import '../../tests/fixtures/outerGitEnv'
import { defineConfig } from 'vitest/config'
import { fromRoot, ROOT } from '../root'

/** CI's coverage floor. The pre-push run adds `APIARY_COVERAGE_MARGIN` (see .husky/pre-push): Linux
 *  CI skips the macOS-only tests and reads about 0.12 lower than a Mac. */
const FLOOR = { lines: 85, statements: 82, functions: 77, branches: 79 }
const margin = Number(process.env.APIARY_COVERAGE_MARGIN ?? '0') || 0

export default defineConfig({
  root: ROOT,
  resolve: { alias: { '@shared': fromRoot('src/shared') } },
  test: {
    globals: true,
    environment: 'node',
    // One temp root per run, removed at the end (tests/fixtures/tmpRoot.ts).
    globalSetup: ['tests/fixtures/tmpRoot.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage/node',
      include: ['src/main/**/*.ts', 'src/shared/**/*.ts', 'src/renderer/state/**/*.ts'],
      exclude: ['src/main/index.ts', 'src/main/app/menu.ts'],
      reporter: ['text-summary', 'json-summary', 'html', 'lcov'],
      // A ratchet, not a target: each is one point under the 1.33.0 measurement, so a change that
      // drops coverage fails `npm run test:coverage` in CI. Raise them when the numbers rise; never lower.
      thresholds: {
        lines: FLOOR.lines + margin, statements: FLOOR.statements + margin,
        functions: FLOOR.functions + margin, branches: FLOOR.branches + margin,
      },
    },
    // unit = pure logic, filesystem-only or fully-mocked; integration = drives a real git or pty
    // subprocess, or loads a native module (better-sqlite3, node-pty). See tests/unit/purity.test.ts
    // for the guard that keeps that split honest.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          fileParallelism: true,
          // A test that reads every source file, or starts a hook script, takes a second or two and
          // overran Vitest's 5 s default whenever the machine was busy.
          testTimeout: 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          setupFiles: ['tests/integration/setup.ts'],
          // A chat, a resident and a pty start through the login shell. A person's own takes seconds to
          // open on a busy machine (7.7 s measured, against 0.15 s for sh), longer than the tests wait.
          env: { SHELL: '/bin/sh' },
          include: ['tests/integration/**/*.test.ts', 'tests/conformance/**/*.test.ts'],
          // These files drive real git and pty subprocesses. Every worker on every core made them
          // contend until a test awaiting real git overran its timeout (about half of runs, at 40-odd
          // files), so the suite ran one file at a time. That cost 13 s then and 290 s by 1.59
          // (294 s serial, 128 s on 4 workers, on an M-series Mac). Half the cores keeps the
          // contention down, and a poll waits up to 5 s, as in the component project: a chat
          // clause's first turn overran the 1 s default under load.
          // GitHub's machines have four cores and nothing else to do, and most of a file's time is
          // waiting for a program: a worker on each took 122 s, three took 144 (one run each).
          fileParallelism: true,
          maxWorkers: process.env.CI ? '100%' : '50%',
          // Its own group, after unit's: Vitest runs one group's projects with one worker count.
          sequence: { groupOrder: 1 },
          // Looked at every 15 ms, not every 50: a test that drives a program polls about five times.
          expect: { poll: { timeout: 5000, interval: 15 } },
          // At Vitest's 5 s default, tests that drive a real process timed out a few per full run.
          testTimeout: 20_000,
        },
      },
    ],
  },
})
