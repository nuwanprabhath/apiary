/** How an OpenCode turn ended: the answer to `session/prompt`, or its error. Pure. */
import type { ChatStopReason, TurnEnd } from '@shared/domain/chat'
import { isFiniteNumber, isRecord } from '@shared/guards'
import { openCodeText, quotedName } from './fields'

/** ACP's own code for "sign in first"; OpenCode says it when a model's provider refused its key. */
const AUTH_REQUIRED = -32000
const QUOTA = -32003
const LIMITS_BY_NAME: ReadonlySet<string> = new Set([
  'provider.quota', 'provider.rate-limit', 'provider.chatgpt-limit', 'provider.chatgpt-workspace-limit', 'provider.go-limit',
  'provider.free-limit', 'provider.budget-limit', 'provider.model-budget-limit',
])

export const OPENCODE_SIGNED_OUT_TEXT = 'OpenCode could not sign in to the provider of this model. Run opencode auth login in a terminal, or choose another model, then try again.'

const ended = (reason: ChatStopReason, error: string | null = null, resetsAtMs: number | null = null): TurnEnd => ({ reason, error, resetsAtMs })

/** `refusedCard`: the person said no to this turn's last card, which stops an OpenCode turn whole. */
export function promptEnd(result: unknown, refusedCard: boolean): TurnEnd {
  const reason = isRecord(result) ? result.stopReason : undefined
  switch (reason) {
    case 'end_turn': return ended('done')
    case 'max_tokens': return ended('length')
    case 'refusal': return ended('refused')
    case 'cancelled': return ended(refusedCard ? 'denied' : 'interrupted')
    default: return ended('failed', `OpenCode ended the turn in a way Apiary cannot read (${quotedName(reason)}).`)
  }
}

/** `error` is the JSON-RPC error whole: which failure it is, and when a limit lifts, are in its `data`. */
export function promptErrorEnd(error: unknown, now: number): TurnEnd {
  const { code, message, data } = isRecord(error) ? error : {}
  const { errorName, retryAfterMs } = isRecord(data) ? data : {}
  const name = openCodeText(errorName)
  const said = openCodeText(message) || (name === '' ? 'OpenCode failed without saying why.' : `OpenCode failed and gave only a name for it: ${quotedName(name)}.`)
  if (code === QUOTA || LIMITS_BY_NAME.has(name)) return ended('quota', said, isFiniteNumber(retryAfterMs) && retryAfterMs >= 0 ? now + retryAfterMs : null)
  return ended('failed', code === AUTH_REQUIRED || name === 'provider.auth' ? OPENCODE_SIGNED_OUT_TEXT : said)
}
