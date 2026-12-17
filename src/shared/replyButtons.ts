const FENCED_BLOCK_RE = /```[\s\S]*?```/g
const SPAN_RE = /`([^`\n]{1,60})`/g
const TRIGGER_RE = /\b(?:say|reply|type|send|answer|respond)\b/i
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

/**
 * What a resident's message invites the person to send: every code span after "say", "reply",
 * "type" or "send" in its sentence (so the one after "or" too), and each list item that opens with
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
      const trigger = TRIGGER_RE.exec(masked.slice(start, end))
      if (trigger !== null) {
        listInvited = true
        for (const m of sentence.matchAll(SPAN_RE)) {
          if (m.index > trigger.index) found.push({ send: m[1] ?? '', mr: nearestRef(sentence, m.index, m[1] ?? '') ?? heading })
        }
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
