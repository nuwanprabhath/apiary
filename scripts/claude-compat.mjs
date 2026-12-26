// Claude Code's row of the release gate (scripts/provider-compat.mjs), from the command line.
//
//   node scripts/claude-compat.mjs record   after the live suite passed: remember this version
//   node scripts/claude-compat.mjs check    exit 1 while the installed version is not the checked one
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { installedVersion, PROVIDER_CHECKS, releaseGaps, verifiedVersion } from './provider-compat.mjs'

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  const { live } = PROVIDER_CHECKS.claude
  if (command === 'record') {
    const version = installedVersion(live)
    if (version === null) { console.error('claude-compat: no claude on PATH'); process.exit(1) }
    writeFileSync(live.file, `${JSON.stringify({ [live.key]: version }, null, 2)}\n`)
    console.log(`claude-compat: checked against Claude Code ${version}`)
  } else if (command === 'check') {
    const gap = releaseGaps(['claude'], PROVIDER_CHECKS, installedVersion, verifiedVersion)
    for (const line of gap) console.log(`claude-compat: ${line}`)
    process.exit(gap.length === 0 ? 0 : 1)
  } else {
    console.error('usage: node scripts/claude-compat.mjs record|check')
    process.exit(2)
  }
}
