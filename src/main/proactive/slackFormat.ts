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

const plainForSlack = (t: string, nameUsers: boolean): string => {
  const noFence = t.replace(/```/g, '').replace(/`/g, "'")
  return nameUsers ? noFence : noFence.replace(/@[A-Za-z0-9_.-]+/g, 'a reviewer')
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
  const nums = o.choices.length === 1 ? 'yes' : o.choices.map((_, i) => String(i + 1)).join(', ')
  lines.push(`Reply ${nums}, no, or tell me what to do instead.`)
  return lines.join('\n')
}

/** The brief's head message; each offer follows as a reply of its own (`offerText`). */
export function briefText(b: Brief, opts: SlackTextOptions): string {
  const sections: [string, string[]][] = [
    ['Nightlies', b.nightlies],
    ['Done for you', b.doneForYou],
    ['Goals at risk', b.goalsAtRisk],
    ['Waiting for you', b.offers.map((o) => o.summary)],
  ]
  const parts = sections
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => [`*${title}*`, ...lines.map((l) => `• ${plainForSlack(l, opts.nameUsers)}`)].join('\n'))
  return parts.length === 0 ? 'Nothing needs you this morning.' : `<@${opts.ownerId}> Good morning.\n\n${parts.join('\n\n')}`
}

export function parseAnswer(text: string, choices: number): OfferAnswer | null {
  const t = text.trim()
  if (t === '') return null
  if (/^(y|yes|yep|ok|okay|go|do it)\b/i.test(t)) return { kind: 'yes' }
  if (/^(n|no|nope|don'?t|skip)\b/i.test(t)) return { kind: 'no' }
  const n = /^(\d)\s*$/.exec(t)
  if (n !== null && Number(n[1]) >= 1 && Number(n[1]) <= choices) return { kind: 'choice', index: Number(n[1]) - 1 }
  return { kind: 'edit', text: t.slice(0, EDIT_MAX) }
}
