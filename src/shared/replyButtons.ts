const FENCED_BLOCK_RE = /```[\s\S]*?```/g
const SPAN_RE = /`([^`\n]{1,60})`/g
const TRIGGER_RE = /\b(?:say|reply|type|send|answer|respond)\b/i
const TRIGGERS_RE = new RegExp(TRIGGER_RE.source, 'gi')
const CONNECTOR_RE = /^[\s,;]*(?:(?:or|and|with|either|then|just)\b[\s,;]*)*$/i
const ALTERNATIVES_RE = /^\s*\(\s*or\s+([^()]{1,40})\)/i
const ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+(?:\*\*|__)?`([^`\n]{1,60})`/
const HEADING_RE = /^\s*#{1,6}\s/
const SENTENCE_END_RE = /(?<=[.!?:])\s+/g
const REF_RE = /!(\d{1,7})\b/g
const FALLBACK_GROUP = 'Replies'

/** A reply a message invites, and the group it is picked from: its MR (`!1968`), a first word several share, or `Replies`. */
export interface ReplyChoice { send: string; group: string }

/** The line with every code span's inside blanked, so a dot in `draft 1.1` ends no sentence. */
function maskSpans(line: string): string {
  return line.replace(SPAN_RE, (m) => '`' + '\u0000'.repeat(m.length - 2) + '`')
}

/** The MR in `own` (the reply itself), else the one in `sentence` nearest to `at`. */
function nearestRef(sentence: string, at: number, own: string): string | null {
  const inOwn = [...own.matchAll(REF_RE)][0]
  if (inOwn !== undefined) return `!${inOwn[1] ?? ''}`
  let best: { iid: string; d: number } | null = null
  for (const m of sentence.matchAll(REF_RE)) {
    const d = Math.abs(m.index - at)
    if (best === null || d < best.d) best = { iid: m[1] ?? '', d }
  }
  return best === null ? null : `!${best.iid}`
}

const shape = (word: string): string => word.replace(/\d+/g, '9')

/** `(or 1.2, 1.3)` at the start of `gap`: `prev` with its last word swapped for each, when each looks like that word; and the rest of the gap. */
function alternatives(prev: string, gap: string): { sends: string[]; rest: string } {
  const m = ALTERNATIVES_RE.exec(gap)
  if (m === null) return { sends: [], rest: gap }
  const words = prev.trim().split(/\s+/)
  const last = words.at(-1) ?? ''
  const alts = (m[1] ?? '').split(/\s*(?:,|\bor\b)\s*/).map((a) => a.trim()).filter((a) => a !== '')
  if (alts.length === 0 || alts.some((a) => shape(a) !== shape(last))) return { sends: [], rest: gap }
  return { sends: alts.map((a) => [...words.slice(0, -1), a].join(' ')), rest: gap.slice(m[0].length) }
}

/** The code spans an invitation ending at `from` names: each one joined to it by only "or", "and", commas and the like. */
function invited(sentence: string, from: number): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = []
  let at = from
  const take = (gap: string, spanAt: number): string => {
    const prev = out.at(-1)
    if (prev === undefined) return gap
    const alt = alternatives(prev.text, gap)
    for (const s of alt.sends) out.push({ text: s, at: spanAt })
    return alt.rest
  }
  for (const m of sentence.matchAll(SPAN_RE)) {
    if (m.index < at) continue
    if (!CONNECTOR_RE.test(take(sentence.slice(at, m.index), m.index))) break
    out.push({ text: m[1] ?? '', at: m.index })
    at = m.index + m[0].length
  }
  if (out.length > 0 && at <= sentence.length) take(sentence.slice(at), at)
  return out
}

/**
 * What a resident's message invites the person to send: the code spans right after "say", "reply",
 * "type" or "send", joined to it by only "or", "and" or commas (`draft 1.1` (or 1.2) counts as two),
 * and each list item that opens with
 * a code span under such a line. Other code (a path, a command shown as an example) invites
 * nothing. In order, each once.
 */
export function replyChoices(text: string): ReplyChoice[] {
  const found: Array<{ send: string; mr: string | null }> = []
  let heading: string | null = null
  let listInvited = false
  for (const line of text.replace(FENCED_BLOCK_RE, '').split('\n')) {
    if (line.trim() === '') continue
    if (HEADING_RE.test(line)) { heading = nearestRef(line, 0, ''); continue }
    const item = ITEM_RE.exec(line)
    if (item !== null) {
      if (listInvited) found.push({ send: item[1] ?? '', mr: nearestRef(line, 0, item[1] ?? '') ?? heading })
      continue
    }
    const masked = maskSpans(line)
    const cuts = [...masked.matchAll(SENTENCE_END_RE)].map((m) => m.index + m[0].length)
    let start = 0
    listInvited = false
    for (const end of [...cuts, line.length]) {
      const sentence = line.slice(start, end)
      const triggers = [...masked.slice(start, end).matchAll(TRIGGERS_RE)]
      if (triggers.length > 0) listInvited = true
      for (const t of triggers) {
        for (const send of invited(sentence, t.index + t[0].length)) found.push({ send: send.text, mr: nearestRef(sentence, send.at, send.text) ?? heading })
      }
      start = end
    }
  }
  const unique = found.filter((c, i) => c.send.trim() !== '' && found.findIndex((o) => o.send === c.send) === i)
  const firstWord = (s: string): string => s.trim().split(/\s+/)[0] ?? ''
  const shared = (w: string): boolean => unique.filter((c) => c.mr === null && firstWord(c.send) === w).length > 1
  return unique.map((c) => ({ send: c.send, group: c.mr ?? (shared(firstWord(c.send)) ? firstWord(c.send) : FALLBACK_GROUP) }))
}

/** A button that sends `send` as if typed, labelled `label` for a person. */
export interface ActionButton { label: string; send: string }

const MR_REF_RE = /!(\d{1,7})\b/g
const READY_RE = /\b(?:okay|ok|ready) to approve\b/i
const NOT_READY_RE = /\bnot (?:yet )?(?:okay|ok|ready)\b|\bblocked\b|\bwaiting on (?:ci|the pipeline)\b/i
const READY_LEAD_RE = /^[\s>*#_\-\d.)]*ready to approve\b/i
const UNPOSTED_RE = /\b(?:review notes?|drafts?|findings?)\b(?:[^.\n]|\d\.\d)*?\b(?:aren't|aren’t|are not|isn't|isn’t|is not|not)\s+(?:been\s+)?posted\b/gi

/**
 * The buttons an MR desk's message earns: Approve !N for each MR it calls okay (or ready) to approve,
 * Publish notes !N for each MR whose review notes it says are not posted. Read from the words, not
 * from a hint the model may leave out; a negated or merely mentioned MR earns none.
 */
export function mrDeskButtons(text: string): ActionButton[] {
  const lines = text.replace(FENCED_BLOCK_RE, '').split('\n')
  const approve: string[] = []
  const publish: string[] = []
  let current: string | null = null
  for (const line of lines) {
    const refs = [...line.matchAll(MR_REF_RE)].map((m) => ({ iid: m[1] ?? '', at: m.index }))
    if (READY_LEAD_RE.test(line) && !NOT_READY_RE.test(line.slice(0, 80))) {
      if (refs.length > 0) for (const r of refs) approve.push(r.iid)
      else if (current !== null) approve.push(current)
    } else {
      refs.forEach((r, i) => {
        const segment = line.slice(r.at, refs[i + 1]?.at ?? line.length)
        if (READY_RE.test(segment) && !NOT_READY_RE.test(segment)) approve.push(r.iid)
      })
    }
    for (const u of line.matchAll(UNPOSTED_RE)) {
      const before = [...line.slice(0, u.index).matchAll(MR_REF_RE)].at(-1)?.[1] ?? current
      if (before !== null) publish.push(before)
    }
    if (refs.length > 0 && !READY_LEAD_RE.test(line)) current = refs.at(-1)?.iid ?? current
  }
  const uniq = (xs: string[]): string[] => [...new Set(xs)]
  return [
    ...uniq(approve).map((n) => ({ label: `Approve !${n}`, send: `approve !${n}` })),
    ...uniq(publish).map((n) => ({ label: `Publish notes !${n}`, send: `publish !${n}` })),
  ]
}
