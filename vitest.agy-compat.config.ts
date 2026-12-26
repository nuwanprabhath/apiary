import './tests/fixtures/outerGitEnv'
import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

// Apiary's readers against what the installed `agy` answers today (tests/agy-compat).
// Opt-in: `npm run test:agy-compat`, which sets APIARY_LIVE_AGY=1. It sends two short prompts to
// real Antigravity, in a scratch folder with its own --gemini-dir; the version it checked is
// recorded in tests/agy-compat/verified.json. Without the variable every test is skipped.
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/agy-compat/**/*.test.ts'],
    testTimeout: 300_000,
    fileParallelism: false,
  },
})
