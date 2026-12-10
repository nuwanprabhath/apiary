import './tests/fixtures/outerGitEnv'
import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

// Apiary's readers against what the installed `claude` writes and draws today (tests/claude-compat).
// Opt-in: `npm run test:claude-compat`, which sets APIARY_LIVE_CLAUDE=1. It spends a few cents of
// real tokens on Haiku; `scripts/claude-compat.mjs` records the version it passed on, and a release
// waits for it whenever Claude Code has changed since.
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/claude-compat/**/*.test.ts'],
    testTimeout: 300_000,
    fileParallelism: false,
  },
})
