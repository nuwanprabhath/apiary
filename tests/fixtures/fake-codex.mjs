#!/usr/bin/env node
// A stand-in for `codex`, so no test reaches the real one. It answers `--version` and nothing else.
if (process.argv[2] === '--version') process.stdout.write('0.0.0\n')
else {
  process.stderr.write('fake-codex: only --version\n')
  process.exit(1)
}
