import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { errorMessage } from '@shared/errors'

/**
 * The dictionary Electron's Chromium looks for in `<userData>/Dictionaries` before it downloads one. The number
 * is Chromium's own (`GetVersionedFileName` in `components/spellcheck/common/spellcheck_common.cc`), so an Electron
 * upgrade can change it: the wrong one is ignored, and every word counts as correct.
 */
const NAME = 'en-US-10-2.bdic'
/** Google's own server, then Chromium's repository on another host: a machine of GitHub's once could not reach the first at all. */
const SOURCES: readonly { url: string; encoding: 'binary' | 'base64' }[] = [
  { url: `https://redirector.gvt1.com/edgedl/chrome/dict/${NAME.toLowerCase()}`, encoding: 'binary' },
  { url: `https://chromium.googlesource.com/chromium/deps/hunspell_dictionaries/+/refs/heads/main/${NAME}?format=TEXT`, encoding: 'base64' },
]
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
  const failures: string[] = []
  for (const { url, encoding } of SOURCES) {
    try {
      const sent = execFileSync('curl', [
        '--silent', '--show-error', '--fail', '--location', '--retry', '2', '--retry-all-errors', '--retry-delay', '5', '--max-time', '20', '--retry-max-time', '60', url,
      ], { maxBuffer: 8 * 1024 * 1024 })
      const file = encoding === 'base64' ? Buffer.from(sent.toString('latin1'), 'base64') : sent
      const got = createHash('sha256').update(file).digest('hex')
      if (got === SHA256) return file
      failures.push(`${url} is not the dictionary this test knows (sha256 ${got})`)
    } catch (e) {
      failures.push(errorMessage(e))
    }
  }
  throw new Error(`No source gave the dictionary: ${failures.join('; ')}`)
}
