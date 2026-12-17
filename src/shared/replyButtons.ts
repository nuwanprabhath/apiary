const REPLY_RE = /\breply\s*(?:with\s+)?`([^`\n]{1,60})`/gi
const FENCED_BLOCK_RE = /```[\s\S]*?```/g

/** What a resident's message asks the person to reply with: each reply `X` (X one line, at most 60 characters), in order, without repeats. */
export function replySuggestions(text: string): string[] {
  const found = [...text.replace(FENCED_BLOCK_RE, '').matchAll(REPLY_RE)].map((m) => m[1] ?? '').filter((s) => s.trim() !== '')
  return [...new Set(found)]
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
