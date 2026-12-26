/** What a waiting request says to the owner in Slack and to Regent. An agent's words never look like Apiary's. */
import type { AskQuestion } from '@shared/askQuestion'
import type { ChatPermissionRequest } from '@shared/domain/chat'
import { canAllowOnce, OPTION_MEANS, plainLine } from '@shared/permissionOptions'
import { plainForSlack } from '../proactive/slackFormat'
import { permissionSummary } from '../residents/activity'

const MAX_WORDS = 600

/** One line that cannot ping, link, fence or break off the line it is in. */
export const outsideForSlack = (text: string): string => plainForSlack(plainLine(text, MAX_WORDS).replace(/`{3,}/g, "'''"), true).replace(/\]\(/g, '] (')

const lowerFirst = (text: string): string => `${text.charAt(0).toLowerCase()}${text.slice(1)}`

/** The agent's own choices, each with what Apiary knows it to mean; null where the card has Apiary's buttons. */
function choices({ options }: ChatPermissionRequest): string | null {
  if (options === undefined || options.length === 0) return null
  return options.map((o) => `“${o.label}” (${o.kind === 'unknown' ? OPTION_MEANS.unknown : lowerFirst(OPTION_MEANS[o.kind])})`).join(', ')
}

function questionLines(questions: AskQuestion[]): string[] {
  const asked = questions.map((q) => `${outsideForSlack(q.question)} ${q.options.map((o, i) => `${String(i + 1)}. ${outsideForSlack(o.label)}`).join('  ')}`)
  return [...asked, 'Reply with a number or your own words, one line per question.']
}

function replyLine(request: ChatPermissionRequest): string {
  if (!canAllowOnce(request)) return 'No single choice allows this once, so "allow" cannot answer it. Choose in Apiary, or reply deny.'
  return `Reply allow${request.options === undefined ? '' : ' (only this once)'}, deny, or allow all (this session, until the task is done).`
}

export function sessionCard(title: string, request: ChatPermissionRequest, questions: AskQuestion[] | null): string {
  const who = `*${outsideForSlack(title)}*`
  if (questions !== null) return [`${who} asks:`, ...questionLines(questions)].join('\n')
  const lines = [`${who} wants to ${outsideForSlack(lowerFirst(permissionSummary(request.toolName, request.input)))}.`]
  const about = outsideForSlack(request.description)
  if (about !== '') lines.push(`_${about}_`)
  for (const term of request.terms ?? []) lines.push(`> ${outsideForSlack(term)}`)
  const offered = choices(request)
  if (offered !== null) lines.push(`In Apiary it offers: ${outsideForSlack(offered)}.`)
  lines.push(replyLine(request))
  return lines.join('\n')
}

/** For Regent. `outside` belongs in a fence; `means` is Apiary's own and goes after it. */
export function requestForRegent(request: ChatPermissionRequest): { outside: string; means: string | null } {
  const offered = choices(request)
  const outside = [
    `${request.toolName}${request.description === '' ? '' : `: ${request.description}`}`,
    JSON.stringify(request.input).slice(0, 1500),
    ...(request.terms ?? []),
    ...(offered === null ? [] : [`Its choices: ${offered}`]),
    `(request id ${request.requestId}; answer with requestId and allow)`,
  ].join('\n')
  if (!canAllowOnce(request)) return { outside, means: 'No single choice allows this once, so allow: true cannot answer it. allow: false refuses it; the owner can choose in Apiary.' }
  return { outside, means: offered === null ? null : 'allow: true takes only the choice that allows this once.' }
}
