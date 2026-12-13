import { SLACK_POST_LIMIT } from '@shared/domain/slack'
import { actionText, type ChoiceTarget, type Offer, type OfferAction, type OfferAnswer } from '@shared/domain/proactive'

export interface SlackTextOptions {
  ownerId: string
  /** False replaces anything that looks like a username with "a reviewer". */
  nameUsers: boolean
  /** Names a choice's target from main's own data; without it every target reads as unknown. */
  describe?: (a: OfferAction) => ChoiceTarget
}

/** What the morning brief says; each list holds one line per item. */
export interface Brief {
  nightlies: string[]
  doneForYou: string[]
  goalsAtRisk: string[]
  offers: Offer[]
}

const ICON = { urgent: ':red_circle:', important: ':large_orange_circle:', minor: ':white_circle:' } as const
/** The longest message or prompt a post shows whole. */
const MESSAGE_MAX = 1500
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

const cutSentence = (a: OfferAction): string => `The message is ${String(actionText(a)?.length ?? 0)} characters; open Apiary to read it before approving.`

const NO_TARGET: ChoiceTarget = { resolved: false, name: 'a target Apiary cannot name', detail: '' }

function slackActionLabel(a: OfferAction, target: ChoiceTarget, cut: boolean): string {
  const resumes = a.kind === 'sendToSession' && a.resumeFirst === true ? ' (Resumes the session first)' : ''
  const who = `${target.name}${target.detail === '' ? '' : ` (${target.detail})`}${resumes}${target.resolved ? '' : ', which Apiary cannot find, so it cannot be approved'}`
  const body = actionText(a)
  const text = body === null ? '' : `: ${cut ? cutSentence(a) : body}`
  switch (a.kind) {
    case 'ciJob': return `${a.op === 'retry' ? 'Retry' : 'Cancel'} job ${String(a.jobId)} on ${a.project}`
    case 'sendToSession': return `Tell the session ${who}${text}`
    case 'startSession': return `${a.investigate ? 'Investigate' : 'Start work'} in ${who}${a.worktree === undefined ? '' : `, new worktree ${a.worktree.name} on branch ${a.worktree.branch}`}${text}`
    case 'askResident': return `Ask the resident ${who}${text}`
  }
}

/** The post's text and, apart, each choice's line, so what a clip left in can be checked. */
function renderOffer(o: Offer, opts: SlackTextOptions, cut: ReadonlySet<number>): { text: string; choiceLines: string[] } {
  const head = [`${ICON[o.importance]} <@${opts.ownerId}>  ${plainForSlack(o.summary, opts.nameUsers)}`, plainForSlack(o.why, opts.nameUsers)]
  const choiceLines = o.choices.map((c, i) => `  ${String(i + 1)}  ${plainForSlack(slackActionLabel(c, opts.describe?.(c) ?? NO_TARGET, cut.has(i)), opts.nameUsers)}`)
  const picks = o.choices.length === 1 ? ['yes'] : o.choices.map((_, i) => String(i + 1))
  const reply = `Reply ${[...picks, 'no'].join(', ')}, or tell me what to do instead.`
  return { text: [...head, ...choiceLines, reply].join('\n'), choiceLines }
}

/**
 * The choices whose text the post does not show: any message over `MESSAGE_MAX`, then, longest first, as many more as it takes
 * for the escaped post, exactly as it is sent, to fit one Slack post (a longer one is split, and only the first piece is a thread
 * that can be answered).
 */
function cutSet(o: Offer, opts: SlackTextOptions): Set<number> {
  const cut = new Set(o.choices.flatMap((c, i) => ((actionText(c)?.length ?? 0) > MESSAGE_MAX ? [i] : [])))
  const longestFirst = o.choices.map((c, i) => ({ i, n: actionText(c)?.length ?? 0 })).filter(({ i, n }) => n > 0 && !cut.has(i)).sort((a, b) => b.n - a.n)
  for (const { i } of longestFirst) {
    if (renderOffer(o, opts, cut).text.length <= SLACK_POST_LIMIT) break
    cut.add(i)
  }
  return cut
}

/** What an offer's post showed: the text sent, the choices in it in full, and the ones in it only as "open Apiary to read it". Anything else was clipped away. */
export interface OfferPost {
  text: string
  shown: number[]
  cut: number[]
}

/**
 * The offer as one post: when it would not fit, the longest messages give way to "open Apiary to read it", and the reason line is
 * clipped as a last resort. What the sent text shows is recorded with the post (`Offer.slack`), and answers are judged by that
 * record, never by a recomputation.
 */
export function offerPost(o: Offer, opts: SlackTextOptions): OfferPost {
  const cut = cutSet(o, opts)
  let { text, choiceLines } = renderOffer(o, opts, cut)
  if (text.length > SLACK_POST_LIMIT) {
    const over = text.length - SLACK_POST_LIMIT + 1
    ;({ text, choiceLines } = renderOffer({ ...o, why: o.why.slice(0, Math.max(0, o.why.length - over * 5)) }, opts, cut))
    text = text.slice(0, SLACK_POST_LIMIT)
  }
  const inPost = o.choices.map((_, i) => text.includes(choiceLines[i] ?? '\u0000'))
  const indexes = (keep: (i: number) => boolean): number[] => o.choices.flatMap((_, i) => (inPost[i] === true && keep(i) ? [i] : []))
  return { text, shown: indexes((i) => !cut.has(i)), cut: indexes((i) => cut.has(i)) }
}

export function offerText(o: Offer, opts: SlackTextOptions): string {
  return offerPost(o, opts).text
}

/**
 * Why a Slack yes or number for choice `index` is refused, else null: only a choice the post showed in full, as recorded with the
 * post, can be approved there. A record from before this existed shows nothing in full.
 */
export function unshownReply(o: Offer, index: number): string | null {
  const choice = o.choices[index]
  if (choice === undefined || o.slack?.shown?.includes(index) === true) return null
  const cut = o.slack?.cut ?? (actionText(choice) === null ? [] : [index])
  return cut.includes(index) ? cutSentence(choice) : 'That choice is not in the Slack post; open Apiary to answer it.'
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
