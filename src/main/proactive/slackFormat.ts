import type { Offer, OfferAction, OfferAnswer } from '@shared/domain/proactive'

export interface SlackTextOptions {
  ownerId: string
  /** False replaces anything that looks like a username with "a reviewer". */
  nameUsers: boolean
}

/** What the morning brief says; each list holds one line per item. */
export interface Brief {
  nightlies: string[]
  doneForYou: string[]
  goalsAtRisk: string[]
  offers: Offer[]
}

const ICON = { urgent: ':red_circle:', important: ':large_orange_circle:', minor: ':white_circle:' } as const
const MESSAGE_MAX = 140
const EDIT_MAX = 2000

/** A handle at a word start: not inside an email (`ci@x.com`) and not a package scope (`@scope/pkg`). */
const HANDLE = /(?<![\w@])@[A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?(?![\w/])/g

/**
 * Untrusted text made inert for Slack: `&`, `<` and `>` are escaped first, so no `<!channel>`, `<@U…>`
 * or `<url|label>` survives, then code fences go and, unless asked, `@handles`.
 */
export function plainForSlack(t: string, nameUsers: boolean): string {
  const escaped = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const noFence = escaped.replace(/```/g, '').replace(/`/g, "'")
  return nameUsers ? noFence : noFence.replace(HANDLE, 'a reviewer')
}

function slackActionLabel(a: OfferAction): string {
  switch (a.kind) {
    case 'ciJob': return `${a.op === 'retry' ? 'Retry' : 'Cancel'} job ${String(a.jobId)} on ${a.project}`
    case 'sendToSession': return `Tell the session: ${a.message.slice(0, MESSAGE_MAX)}`
    case 'startSession': return `${a.investigate ? 'Investigate' : 'Start work'} in a new ${a.worktree === undefined ? 'session' : `worktree ${a.worktree.name}`}`
    case 'askResident': return `Ask the resident: ${a.message.slice(0, MESSAGE_MAX)}`
  }
}

export function offerText(o: Offer, opts: SlackTextOptions): string {
  const lines = [`${ICON[o.importance]} <@${opts.ownerId}>  ${plainForSlack(o.summary, opts.nameUsers)}`, plainForSlack(o.why, opts.nameUsers)]
  o.choices.forEach((c, i) => { lines.push(`  ${String(i + 1)}  ${plainForSlack(slackActionLabel(c), opts.nameUsers)}`) })
  const picks = o.choices.length === 1 ? ['yes'] : o.choices.map((_, i) => String(i + 1))
  lines.push(`Reply ${[...picks, 'no'].join(', ')}, or tell me what to do instead.`)
  return lines.join('\n')
}

/** The brief's head message: the offers in it are numbered here and each is posted on its own (`offerText`). */
export function briefText(b: Brief, opts: SlackTextOptions): string {
  const bullets = (lines: string[]): string[] => lines.map((l) => `• ${plainForSlack(l, opts.nameUsers)}`)
  const sections: [string, string[]][] = [
    ['Nightlies', bullets(b.nightlies)],
    ['Done for you', bullets(b.doneForYou)],
    ['Goals at risk', bullets(b.goalsAtRisk)],
    ['Needs your answer', b.offers.map((o, i) => `${String(i + 1)}. ${plainForSlack(o.summary, opts.nameUsers)}`)],
  ]
  const parts = sections
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => [`*${title}*`, ...lines].join('\n'))
  return parts.length === 0 ? 'Nothing needs you this morning.' : `<@${opts.ownerId}> Good morning.\n\n${parts.join('\n\n')}`
}

const TAIL = String.raw`(?:[\s,]+(?:please|thanks|thank you))?[\s.!]*$`
const SAYS_YES = new RegExp(String.raw`^(?:y|yes|yep|yeah|ok|okay|go|do it)${TAIL}`, 'i')
const SAYS_NO = new RegExp(String.raw`^(?:n|no|nope|don'?t|skip)${TAIL}`, 'i')
const NUMBER = new RegExp(String.raw`^(\d{1,2})${TAIL}`, 'i')

/**
 * Yes, no or a choice number only when that is the whole reply; anything else (and a bare yes
 * when there is more than one choice) is an edit carrying the full text for Regent to read.
 */
export function parseAnswer(text: string, choices: number): OfferAnswer | null {
  const t = text.trim()
  if (t === '') return null
  const edit: OfferAnswer = { kind: 'edit', text: t.slice(0, EDIT_MAX) }
  if (SAYS_YES.test(t)) return choices > 1 ? edit : { kind: 'yes' }
  if (SAYS_NO.test(t)) return { kind: 'no' }
  const n = NUMBER.exec(t)
  const index = n === null ? 0 : Number(n[1])
  return index >= 1 && index <= choices ? { kind: 'choice', index: index - 1 } : edit
}
