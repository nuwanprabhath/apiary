import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

/** The dictionary Electron's Chromium looks for in `<userData>/Dictionaries` before it downloads one. */
const NAME = 'en-US-10-1.bdic'
const SOURCE = 'https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-1.bdic'
const SHA256 = 'a075b01d9b015c616511a9e87da77da3d9881621db32f584e4606ddabf1c1100'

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
