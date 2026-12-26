#!/usr/bin/env node
// A stand-in for `codex`, so no test reaches the real one. It answers `--version` and nothing else,
// unless a drive of the real app sets APIARY_FAKE_AGENTS (a folder): then it is the conformance kit's, acting from there.
const agents = process.env.APIARY_FAKE_AGENTS
if (agents) {
  process.env.APIARY_FAKE_STAGE = `${agents}/codex/stage`
  await import('../providers/codex/fake.mjs')
} else if (process.argv[2] === '--version') process.stdout.write('0.0.0\n')
else {
  process.stderr.write('fake-codex: only --version\n')
  process.exit(1)
}
