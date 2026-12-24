import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

/**
 * The dictionary Electron's Chromium looks for in `<userData>/Dictionaries` before it downloads one. The number
 * is Chromium's own (`GetVersionedFileName` in `components/spellcheck/common/spellcheck_common.cc`), so an Electron
 * upgrade can change it: the wrong one is ignored, and every word counts as correct.
 */
const NAME = 'en-US-10-2.bdic'
const SOURCE = `https://redirector.gvt1.com/edgedl/chrome/dict/${NAME.toLowerCase()}`
const SHA256 = 'b0d80e6b6c5491879365e176ecbd98074602a663429bcfcfb0a5a8375c051f13'

/** What to look at when no word is ever misspelled. */
export const NO_DICTIONARY_HINT = `Chromium loaded no dictionary: does this Electron still look for ${NAME}? See tests/e2e/spellDictionary.ts`

/** Chromium's own request goes nowhere, so only the file given to the profile can answer. */
export const NO_DICTIONARY_DOWNLOAD = '--host-resolver-rules=MAP redirector.gvt1.com ~NOTFOUND'

/** Longer than every attempt of `linuxDictionary` together. */
export const DICTIONARY_LIMIT_MS = 180_000

/**
 * The profile files that give a Linux launch its English dictionary; none on macOS, which has its
 * own. Chromium asks Google for it once per launch and never again, so one failed request left a
 * whole run without one. Fetched here instead, with retries, and checked.
 */
export function linuxDictionary(): Record<string, Buffer> {
  if (process.platform !== 'linux') return {}
  return { [`Dictionaries/${NAME}`]: fetchDictionary() }
}

function fetchDictionary(): Buffer {
  const file = execFileSync('curl', [
    '--silent', '--show-error', '--fail', '--location', '--retry', '6', '--retry-all-errors', '--retry-delay', '5', '--max-time', '20', '--retry-max-time', '150', SOURCE,
  ], { maxBuffer: 8 * 1024 * 1024 })
  const got = createHash('sha256').update(file).digest('hex')
  if (got !== SHA256) throw new Error(`The dictionary from ${SOURCE} is not the one this test knows (sha256 ${got})`)
  return file
}
