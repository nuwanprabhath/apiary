/** The choices an agent offers on a permission card: how they are shown, and which one a plain yes or no stands for. */
import { MAX_OPTION_ID, type ChatDecision, type ChatPermissionRequest, type PermissionOption, type PermissionOptionKind, type PlainDecision } from './domain/chat'

const MAX_OPTIONS = 8
const MAX_OPTION_LABEL = 80
const MAX_TERMS = 4
const MAX_TERM = 240

/** Letters and signs that draw nothing. */
const BLANK = /[\u115f\u1160\u2800\u3164\uffa0]/g

/** One line of the agent's text, without characters that hide, reorder or break it. */
export function plainLine(text: string, max: number): string {
  const line = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[\p{Cf}\p{Cs}]/gu, '').replace(BLANK, ' ').replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

const NO_LABEL: Record<PermissionOptionKind, string> = {
  'allow-once': 'Allow once', 'allow-always': 'Always allow', 'reject-once': 'Reject', 'reject-always': 'Always reject', unknown: 'A choice with no name',
}

/**
 * The options that can be shown. Two with one id are both left out: which was chosen could not be told. What is left
 * of a kind that lost one is `unknown`, so no plain answer takes it for the only one of its kind.
 */
function usableOptions(options: readonly PermissionOption[]): PermissionOption[] {
  const uses = new Map<string, number>()
  for (const { id } of options) uses.set(id, (uses.get(id) ?? 0) + 1)
  const usable = options.filter((o) => o.id !== '' && o.id.length <= MAX_OPTION_ID && uses.get(o.id) === 1).slice(0, MAX_OPTIONS)
  const kept = new Set(usable)
  const short = new Set(options.filter((o) => !kept.has(o)).map((o) => o.kind))
  return usable.map((o) => ({ id: o.id, kind: short.has(o.kind) ? 'unknown' : o.kind, label: plainLine(o.label, MAX_OPTION_LABEL) || NO_LABEL[o.kind] }))
}

/** The request as it may be shown and answered: the words are the agent's, so they are cut to size. */
export function shownRequest(request: ChatPermissionRequest): ChatPermissionRequest {
  const { options, terms } = request
  if (options === undefined && terms === undefined) return request
  const shown = usableOptions(options ?? [])
  return {
    ...request,
    ...(options !== undefined && { options: shown, canAlwaysAllow: only(shown, 'allow-always') !== null }),
    ...(terms !== undefined && { terms: terms.slice(0, MAX_TERMS).map((t) => plainLine(t, MAX_TERM)).filter((t) => t !== '') }),
  }
}

/** Two of a kind reach differently far, and a plain answer cannot say which it means. */
function only(options: readonly PermissionOption[], kind: PermissionOptionKind): PermissionOption | null {
  const [option, ...others] = options.filter((o) => o.kind === kind)
  return others.length === 0 ? option ?? null : null
}

/** The one option a plain answer stands for, never a wider one or one of an unknown kind; null when there is none. */
function optionFor(options: readonly PermissionOption[], decision: PlainDecision): PermissionOption | null {
  if (decision.behavior === 'deny') return only(options, 'reject-once')
  return (decision.always === true ? only(options, 'allow-always') : null) ?? only(options, 'allow-once')
}

/**
 * What an answer to `card` is passed on as: an option the card has, or a plain answer where it has none of its own.
 * A refusal always goes through. Throws for an option that was not offered, and for a yes no single option means.
 */
export function answerTo(card: ChatPermissionRequest, decision: ChatDecision): ChatDecision {
  const { options } = card
  if (decision.behavior === 'choose') {
    if (options?.some((o) => o.id === decision.optionId) !== true) throw new Error('That choice was not offered.')
    return decision
  }
  if (options === undefined) return decision
  const option = optionFor(options, decision)
  if (option !== null) return { behavior: 'choose', optionId: option.id, ...(decision.behavior === 'deny' && decision.message !== undefined && { message: decision.message }) }
  if (decision.behavior === 'deny') return decision
  throw new Error('No single choice allows this once. Choose on the card, or stop the turn.')
}

/** Whether a plain yes has one meaning here, "this once": `answerTo` refuses it otherwise. */
export const canAllowOnce = ({ options }: ChatPermissionRequest): boolean => options === undefined || only(options, 'allow-once') !== null

/** Apiary's own words for a choice, since the label is the agent's. */
export const OPTION_MEANS: Record<PermissionOptionKind, string> = {
  'allow-once': 'Allows this once', 'allow-always': 'Allows this now and later', 'reject-once': 'Refuses this once', 'reject-always': 'Refuses this now and later',
  unknown: 'Apiary does not know what this allows',
}

/** For an agent whose cards have Apiary's buttons only: nothing else is ever sent on to it. */
export function plainAnswer(decision: ChatDecision): PlainDecision {
  if (decision.behavior === 'choose') throw new Error('That choice was not offered.')
  return decision
}
