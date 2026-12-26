import '../../tests/fixtures/outerGitEnv'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { fromRoot, ROOT } from '../root'
import { realpathSync } from 'node:fs'
import { searchForWorkspaceRoot } from 'vite'
import { mouse, emulateMedia, ownFrame, browserAnswers } from '../../tests/component/commands'
import { followRequest, runWatch } from '../../tests/component/runWatch'
import { EvenShards } from '../../tests/component/evenShards'

/**
 * Component tests: the renderer in real Chromium (Vitest browser mode, Playwright provider)
 * against a fake `window.apiary` — see tests/component/renderApp.tsx. Separate from
 * unit.config.ts because those run in Node against main-process code; these mount the renderer
 * in a browser environment and need neither Node's modules nor Electron.
 */
export default defineConfig({
  plugins: [react(), {
    name: 'run-watch',
    configureServer: (server) => { server.middlewares.use(followRequest) },
    // Added to the reporters here, so that `--reporter` on the command line does not take it away.
    configureVitest: ({ vitest }) => { if (!vitest.config.watch) vitest.config.reporters.push(runWatch()) },
  }],
  root: ROOT,
  resolve: { alias: { '@shared': fromRoot('src/shared') } },
  // An agent worktree links `node_modules` to the main checkout's, outside the worktree's root, so
  // Vite refused files it serves without pre-bundling (`@vitest/coverage-v8/browser`): coverage
  // failed in every file. Allowing the link's real path keeps the guard for everything else.
  server: { fs: { allow: [searchForWorkspaceRoot(ROOT), realpathSync(fromRoot('node_modules'))] } },
  test: {
    include: ['tests/component/**/*.test.tsx'],
    sequence: { sequencer: EvenShards },
    // Vitest keeps one core back; on GitHub's machines of four, using it takes about an eighth off the time.
    ...(process.env.CI ? { maxWorkers: 4 } : {}),
    setupFiles: ['tests/component/setup.ts'],
    // Screenshots of every UI scenario state, for `npm run ui:review` (which sets this); a plain run
    // audits every state and saves only the screenshot of a state that fails (tests/component/ui/review.ts).
    provide: { uiShots: process.env.APIARY_UI_SHOTS === '1' },
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage/component',
      include: ['src/renderer/**/*.{ts,tsx}', 'src/shared/**/*.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      // A ratchet, not a target: each is one point under the 1.33.0 measurement, so a change that
      // drops coverage fails `npm run test:coverage` in CI. Raise them when the numbers rise; never lower.
      // One shard (CI splits the suite) covers a part of it: the merge of all the shards is measured.
      ...(process.argv.some((arg) => arg.startsWith('--shard')) ? {} : { thresholds: { lines: 68, statements: 65, functions: 72, branches: 59 } }),
    },
    // An assertion on an element not there yet fails its first attempt by printing the whole page
    // (the locator error embeds the DOM, formatted at unlimited depth) — which for the full app
    // overflowed the stack and took over a second, the entire default timeout, so the retry that
    // would have found the element never ran. No DOM dump, and a timeout with room for retries.
    env: { DEBUG_PRINT_LIMIT: '0' },
    expect: { poll: { timeout: 5000 } },
    browser: {
      enabled: true,
      // Vitest 4+ moved the browser provider out into its own package; `instances` replaces the
      // old `name: 'chromium'`.
      provider: playwright({
        // The page around the test iframe, big enough that the iframe is drawn at its own size —
        // a scaled iframe would put the real mouse somewhere other than where the test measured.
        contextOptions: { viewport: { width: 1600, height: 1000 } },
        // On GitHub a page now and then got no frame any more after a resize. The signs are those of a Chromium bug
        // (https://crbug.com/590693531: without a GPU, the wake-up for a tile being drawn ahead is lost), though that
        // is not proven here. With this no tile is drawn ahead. Remove it once Playwright's Chromium has the fix.
        launchOptions: { args: ['--disable-best-effort-tasks'] },
      }),
      instances: [{ browser: 'chromium' }],
      headless: true,
      viewport: { width: 1400, height: 900 },
      screenshotFailures: false,
      commands: { mouse, emulateMedia, ownFrame, browserAnswers },
    },
  },
})
