import '../../tests/fixtures/outerGitEnv'
import { defineConfig } from '@playwright/test'
import { fromRoot } from '../root'

/**
 * Two projects, so most of the suite runs in parallel and the few tests that cannot share the
 * machine do not have to.
 *
 * Every test launches its own app against its own fixture home and `--user-data-dir`, and the app
 * takes no single-instance lock, opens no fixed port and registers no global shortcut — so tests
 * are independent by construction. The exceptions are tagged `@serial`: the ones that use the OS
 * clipboard (one per machine), OS window focus, or measure the machine itself (typing under load,
 * a resize rate). They run one at a time, after the parallel project, on a quiet machine. Because
 * they depend on it, a failure in the parallel project skips them; run them on their own with
 * `npx playwright test --config config/playwright/e2e.config.ts --project=serial --no-deps`.
 *
 * `@smoke` marks a short run through the main paths (`npm run test:e2e:smoke`).
 */
export default defineConfig({
  testDir: fromRoot('tests/e2e'),
  // The load benchmark runs only when asked for (`npm run bench:load`): minutes long, it measures the
  // machine, and its default mode spends real tokens. The resource budget (`npm run test:budget`)
  // writes 850 MB of transcripts; nightly-budget.yml runs it.
  testIgnore: [
    ...(process.env.APIARY_BENCH_LOAD === '1' ? [] : ['**/bench/loadPerf.spec.ts']),
    ...(process.env.APIARY_BUDGET === '1' ? [] : ['**/bench/resourceBudget.spec.ts']),
  ],
  // Fetches Electron's binary once, before the workers race to (see the file).
  globalSetup: fromRoot('tests/e2e/globalSetup.ts'),
  timeout: 60000,
  expect: { timeout: 15000 },
  // A CI runner has fewer cores, and each worker is a whole Electron app.
  workers: process.env.CI ? 2 : 4,
  // One retry on CI turns a flake into a report annotated "flaky" instead of a red build, while
  // still surfacing it rather than hiding it outright. `forbidOnly` stops an accidental
  // `test.only` from silently narrowing a CI run to one test (TEST-10).
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }], ['junit', { outputFile: fromRoot('test-results/junit.xml') }], ['json', { outputFile: fromRoot('test-results/results.json') }]]
    : 'list',
  // A failed test keeps its trace and video under test-results/, which the nightly uploads.
  use: { trace: 'retain-on-failure', video: 'retain-on-failure' },
  projects: [
    { name: 'parallel', grepInvert: /@serial/, fullyParallel: true },
    { name: 'serial', grep: /@serial/, workers: 1, dependencies: ['parallel'] },
  ],
})
