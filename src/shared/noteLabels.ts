import type { Reach } from './domain/proactive'

const LABEL_MAX = 120
const CHECK_BACK_SHOWN_MAX = 80
const GROUP_SHOWN = 3
const NOTHING = /^(?:quiet|nothing new|nothing to do|nothing to report)\.?$/i
const BRACKETED = /\[[^\]]*\]/g
const MEMORY_NOTE = /\(memory:[^)]*\)?/gi
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const HEX_ID = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gi
const SLACK_TS = /\b\d{10}\.\d{6}\b/g

/** A label for a person: no ids, hashes, Slack timestamps or bracketed prefixes, one line, cut at `max`. */
export function humanLabel(text: string, max: number = LABEL_MAX): string {
  const plain = text.replace(BRACKETED, ' ').replace(MEMORY_NOTE, ' ').replace(UUID, ' ').replace(SLACK_TS, ' ').replace(HEX_ID, ' ')
    .replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').trim()
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain
}

export function checkBackLabel(about: string): string {
  const what = humanLabel(about, CHECK_BACK_SHOWN_MAX)
  return what === '' ? 'Check-back' : `Check-back: ${what}`
}

/** One chip for check-backs that fire together: the count and the first few subjects. */
export function groupedCheckBackLabel(abouts: readonly string[]): string {
  if (abouts.length === 1) return checkBackLabel(abouts[0] ?? '')
  const names = abouts.map((a) => humanLabel(a, 40)).filter((a) => a !== '')
  const list = names.slice(0, GROUP_SHOWN).join(', ') + (names.length > GROUP_SHOWN ? ', …' : '')
  return `${String(abouts.length)} check-backs` + (names.length === 0 ? '' : `: ${list}`)
}

export function signalsLabel(reach: Reach): string {
  return reach === 'slack' ? 'Checked signals (Slack)' : 'Checked signals (in app)'
}

export function sessionLookLabel(title: string, what: 'finished a turn' | 'stopped'): string {
  const t = humanLabel(title, 60)
  if (t === '') return 'Looked at a session'
  return what === 'stopped' ? `${t} stopped` : `Looked at ${t}`
}

/** A whole answer that only says there was nothing to do: one to three words, no links or numbers. */
export function isNothingToDo(answer: string): boolean {
  const t = answer.trim()
  return t.split(/\s+/).length <= 3 && NOTHING.test(t) && !/https?:|\d/.test(t)
}
