import { isRecord } from '@shared/guards'

/** The playbooks server's name in a session's MCP config; Claude Code names its tools `mcp__<server>__<tool>`. */
export const PLAYBOOKS_SERVER = 'apiary-playbooks'
export const FOLLOWING_TOOL = `mcp__${PLAYBOOKS_SERVER}__following`

/** How a `following` call ended. `unasked`: no one could be asked, so the last values were used. */
export type FollowOutcome = 'accepted' | 'declined' | 'unasked' | 'paused' | 'missing'
const OUTCOMES: readonly FollowOutcome[] = ['accepted', 'declined', 'unasked', 'paused', 'missing']

/** The first line of a `following` result: enough for the timeline row without the playbook store. */
export interface FollowingHeader {
  id: string
  name: string
  updated: string
  outcome: FollowOutcome
  values: Record<string, string>
}

const HEADER_PREFIX = '[apiary-playbook '

export function followingHeader(h: FollowingHeader): string {
  return `${HEADER_PREFIX}${JSON.stringify(h)}]`
}

/** The header on the first line of a `following` result, or null for any other text. */
export function parseFollowingHeader(resultText: string): FollowingHeader | null {
  const line = resultText.split('\n', 1)[0] ?? ''
  if (!line.startsWith(HEADER_PREFIX) || !line.endsWith(']')) return null
  let v: unknown
  try {
    v = JSON.parse(line.slice(HEADER_PREFIX.length, -1))
  } catch {
    return null
  }
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.name !== 'string' || typeof v.updated !== 'string') return null
  if (typeof v.outcome !== 'string' || !OUTCOMES.includes(v.outcome as FollowOutcome) || !isRecord(v.values)) return null
  const values: Record<string, string> = {}
  for (const [k, val] of Object.entries(v.values)) if (typeof val === 'string') values[k] = val
  return { id: v.id, name: v.name, updated: v.updated, outcome: v.outcome as FollowOutcome, values }
}

/** The instructions after the header line. */
export function followingBody(resultText: string): string {
  const at = resultText.indexOf('\n')
  return at < 0 ? '' : resultText.slice(at + 1).replace(/^\n+/, '')
}
