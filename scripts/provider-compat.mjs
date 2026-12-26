// The release gate for the agents Apiary runs: one row per released provider, either a live check
// with the version it last passed on, or an explicit `preview` label. Each program changes what it
// writes, draws and answers without notice, and the recorded fixtures go on passing, so a release
// waits until the installed version has been checked. CI has none of the programs installed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/**
 * A provider shipped without a live check says so here: `{ preview: true }`.
 * `run` is what a person types to pay what is owed.
 */
export const PROVIDER_CHECKS = {
  claude: { live: { program: 'claude', name: 'Claude Code', file: 'tests/claude-compat/verified.json', key: 'claudeCode', run: 'npm run test:claude-compat (a few cents of Haiku)' } },
  antigravity: { live: { program: 'agy', name: 'agy', file: 'tests/agy-compat/verified.json', key: 'agy', run: 'npm run test:agy-compat (two short prompts)' } },
}

/** The version in what `--version` prints ("2.1.341 (Claude Code)"), or null when there is none. */
export function parseVersion(output) {
  return /(\d+\.\d+\.\d+)/.exec(output ?? '')?.[1] ?? null
}

export function installedVersion(live) {
  try {
    return parseVersion(execFileSync(live.program, ['--version'], { encoding: 'utf8', timeout: 30_000 }))
  } catch {
    return null
  }
}

export function verifiedVersion(live) {
  try {
    return JSON.parse(readFileSync(live.file, 'utf8'))[live.key] ?? null
  } catch {
    return null
  }
}

/**
 * What a release still owes, one line each. A released provider needs a row; a live one needs a
 * recorded version, and the installed program, where there is one, must be that version.
 * @returns {string[]}
 */
export function releaseGaps(released, checks, installed, verified) {
  return released.flatMap((id) => {
    const row = checks[id]
    if (row?.preview === true) return []
    const live = row?.live
    if (live === undefined) return [`${id} is released with neither a live check nor the preview label: give it a row in scripts/provider-compat.mjs`]
    const checked = verified(live)
    if (checked === null) return [`${live.name} has never passed its live check: run ${live.run}`]
    const found = installed(live)
    if (found === null || found === checked) return []
    return [`${live.name} ${found} is installed but Apiary was last checked against ${checked}: run ${live.run}`]
  })
}

/** The table's own providers, against what is installed here. `tests/unit/release.test.ts` holds the table to the released ones. */
export function releaseGapsNow() {
  return releaseGaps(Object.keys(PROVIDER_CHECKS), PROVIDER_CHECKS, installedVersion, verifiedVersion)
}

/**
 * The record of a live run, from the state of every one of its cases; null unless each ran and
 * passed, since a filtered run proves nothing of what it left out.
 * @returns {Record<string, string | number> | null}
 */
export function liveRecord(key, version, states, date) {
  const parsed = parseVersion(version)
  if (parsed === null || states.length === 0 || states.some((state) => state !== 'pass')) return null
  return { [key]: parsed, cases: states.length, date }
}
