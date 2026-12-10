// Which Claude Code version Apiary's readers were last checked against on the real thing
// (`npm run test:claude-compat`), and whether the installed one is newer. Claude Code changes what
// it writes and draws without notice (a paste's tags, an agent's result, a note's symbol), and the
// recorded fixtures go on passing, so a release waits until the installed version has been checked.
//
//   node scripts/claude-compat.mjs record   after the live suite passed: remember this version
//   node scripts/claude-compat.mjs check    exit 1 while the installed version is not the checked one
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const VERIFIED_FILE = 'tests/claude-compat/verified.json'

/** The version `claude --version` prints ("2.1.341 (Claude Code)"), or null when there is none. */
export function parseVersion(output) {
  return /(\d+\.\d+\.\d+)/.exec(output ?? '')?.[1] ?? null
}

function installedVersion() {
  try {
    return parseVersion(execFileSync('claude', ['--version'], { encoding: 'utf8', timeout: 30_000 }))
  } catch {
    return null
  }
}

function verifiedVersion() {
  try {
    return JSON.parse(readFileSync(VERIFIED_FILE, 'utf8')).claudeCode ?? null
  } catch {
    return null
  }
}

/**
 * What a release still owes the check: nothing when the installed Claude Code is the checked one
 * (or none is installed, as on CI), else one line naming the run that settles it.
 * @param {string | null} installed
 * @param {string | null} verified
 * @returns {string[]}
 */
export function compatGap(installed, verified) {
  if (installed === null || installed === verified) return []
  return [`Claude Code ${installed} is installed but Apiary was last checked against ${verified ?? 'no version'}: run npm run test:claude-compat (a few cents of Haiku)`]
}

export function compatGapNow() {
  return compatGap(installedVersion(), verifiedVersion())
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  if (command === 'record') {
    const version = installedVersion()
    if (version === null) { console.error('claude-compat: no claude on PATH'); process.exit(1) }
    writeFileSync(VERIFIED_FILE, `${JSON.stringify({ claudeCode: version }, null, 2)}\n`)
    console.log(`claude-compat: checked against Claude Code ${version}`)
  } else if (command === 'check') {
    const gap = compatGapNow()
    for (const line of gap) console.log(`claude-compat: ${line}`)
    process.exit(gap.length === 0 ? 0 : 1)
  } else {
    console.error('usage: node scripts/claude-compat.mjs record|check')
    process.exit(2)
  }
}
