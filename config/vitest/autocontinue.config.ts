import '../../tests/fixtures/outerGitEnv'
import { defineConfig } from 'vitest/config'
import { fromRoot, ROOT } from '../root'

// The auto-continue bed (tests/autocontinue). Opt-in: `npm run test:autocontinue`. It builds an
// Ubuntu 26.04 image with this checkout's .deb and reboots it, so the timeouts are minutes.
export default defineConfig({
  root: ROOT,
  resolve: { alias: { '@shared': fromRoot('src/shared') } },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/autocontinue/**/*.test.ts'],
    testTimeout: 1_200_000,
    hookTimeout: 3_600_000,
    fileParallelism: false,
  },
})
