#!/usr/bin/env node
// A stand-in for `opencode`, so no test reaches the real one. It answers `--version` and nothing else,
// unless a drive of the real app sets APIARY_FAKE_AGENTS (a folder): then it is the conformance kit's, acting from there.
const agents = process.env.APIARY_FAKE_AGENTS
if (agents) {
  process.env.APIARY_FAKE_STAGE = `${agents}/opencode/stage`
  await import('../providers/opencode/fake.mjs')
} else if (process.argv[2] === '--version') process.stdout.write('0.0.0\n')
else {
  process.stderr.write('fake-opencode: only --version\n')
  process.exit(1)
}
