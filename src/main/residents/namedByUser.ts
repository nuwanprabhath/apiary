import type { ResidentMessage } from '@shared/domain/residents'

/**
 * Whether a message the person typed names MR `iid` (`!1675`, `1675`, or its URL). Only typed
 * messages count: a quick action's label, the agent's words and what it read from GitLab never do,
 * so text planted in an MR cannot name another one for it.
 */
export function namedByUser(messages: readonly ResidentMessage[], iid: number): boolean {
  const mention = new RegExp(`(?<![\\w.:-])!?${String(iid)}(?![\\w:-]|\\.\\d)`)
  return messages.some((m) => m.role === 'user' && m.action !== true && m.note !== true && mention.test(m.text))
}
