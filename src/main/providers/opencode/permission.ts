/** `session/request_permission`: what the person is asked, with the choices OpenCode itself offers. Pure. */
import type { PermissionOption, PermissionOptionKind } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import type { AcpAsk, AcpReply } from '../acp/dialect'
import { childSessionOf } from './child'
import { openCodeRecords, openCodeText } from './fields'
import { openCodeTool } from './tools'

/** What each kind of option means at OpenCode, which its own label does not say. */
const KINDS: Readonly<Record<string, { kind: PermissionOptionKind; label: string }>> = {
  allow_once: { kind: 'allow-once', label: 'Allow once' },
  allow_always: { kind: 'allow-always', label: 'Always allow in this project' },
  reject_once: { kind: 'reject-once', label: 'Reject and stop' },
}

export const KEPT_FOR_PROJECT_TEXT = 'OpenCode keeps “Always allow” for this project, in later chats too.'
export const REJECT_STOPS_TEXT = 'Rejecting stops the whole turn. To go another way, say so in your next message.'

const NOTHING_ALLOWED = { outcome: { outcome: 'cancelled' } } as const

/** One of a kind Apiary does not know keeps OpenCode's own words. */
function sentOption(sent: Record<string, unknown>): PermissionOption {
  const kind = openCodeText(sent.kind)
  const known = Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined
  return { id: openCodeText(sent.optionId), ...(known ?? { kind: 'unknown', label: openCodeText(sent.name) }) }
}

export function openCodePermission(params: unknown): AcpAsk {
  const call = isRecord(params) && isRecord(params.toolCall) ? params.toolCall : null
  if (call === null || (openCodeText(call.name) === '' && openCodeText(call.title) === '')) {
    return { kind: 'refused', note: 'OpenCode asked for permission without saying for what, so it was refused and the turn stopped.', result: NOTHING_ALLOWED }
  }
  const options = openCodeRecords(isRecord(params) ? params.options : null).map(sentOption)
  /** Two of a kind reach differently far, and a plain answer cannot say which it means. */
  const only = (kind: PermissionOptionKind): string | null => {
    const [option, ...more] = options.filter((o) => o.kind === kind)
    return more.length === 0 ? option?.id ?? null : null
  }
  const { name, input } = openCodeTool(call)
  const title = openCodeText(call.title)
  const child = childSessionOf(call) ?? childSessionOf(params)
  const asker = child === null ? '' : `Asked by a subagent${child.title === null ? '' : ` (${child.title})`}. `
  const always = only('allow-always') !== null
  const selected = (optionId: string): AcpReply => ({ result: { outcome: { outcome: 'selected', optionId } } })
  return {
    kind: 'permission',
    request: {
      toolName: name, input, canAlwaysAllow: always, options,
      description: `${asker}${title === input.command || title === call.name ? '' : title}`.trim(),
      terms: [...(always ? [KEPT_FOR_PROJECT_TEXT] : []), REJECT_STOPS_TEXT],
    },
    cancelled: NOTHING_ALLOWED,
    // A subagent can ask after the turn has ended.
    background: child !== null,
    reply: (decision) => {
      if (decision.behavior === 'choose') {
        return options.filter((o) => o.id === decision.optionId).length === 1 ? selected(decision.optionId) : { problem: 'That choice was not offered.' }
      }
      if (decision.behavior === 'deny') {
        const reject = only('reject-once')
        return reject === null ? { result: NOTHING_ALLOWED } : selected(reject)
      }
      const allow = only(decision.always === true ? 'allow-always' : 'allow-once')
      return allow === null
        ? { problem: `OpenCode offered no way to ${decision.always === true ? 'always allow this' : 'allow this once'}. Press Stop to end the turn.` }
        : selected(allow)
    },
  }
}
