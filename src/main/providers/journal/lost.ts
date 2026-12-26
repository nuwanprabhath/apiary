/** What a journal holds that the provider's own replay of the conversation no longer does. */
import type { TranscriptMessage } from '@shared/domain/transcript'

/** Starts the id of a message that shows a plan: a live event only, which no replay repeats. */
export const PLAN_ID_PREFIX = 'plan-'
export const isPlan = (m: TranscriptMessage): boolean => m.uuid.startsWith(PLAN_ID_PREFIX)

interface Said { calls: string[]; user: string[]; assistant: string[] }

function saidIn(messages: readonly TranscriptMessage[]): Said {
  const said: Said = { calls: [], user: [], assistant: [] }
  for (const m of messages) {
    for (const b of m.blocks) {
      if (b.type === 'tool_use') said.calls.push(`use ${b.id}`)
      else if (b.type === 'tool_result') said.calls.push(`result ${b.toolUseId}`)
      else if (b.type !== 'thinking' && 'text' in b && b.text.trim() !== '') said[m.role].push(b.text.trim())
    }
  }
  return said
}

/** The texts of `known` that `replay` has no copy of, each copy answering for one text; and the copies left over. */
function unmatched(known: readonly string[], replay: readonly string[]): { missing: string[]; spare: string[] } {
  const spare = new Map<string, number>()
  for (const text of replay) spare.set(text, (spare.get(text) ?? 0) + 1)
  const missing = known.filter((text) => {
    const copies = spare.get(text) ?? 0
    if (copies > 0) spare.set(text, copies - 1)
    return copies === 0
  })
  return { missing, spare: [...spare].flatMap(([text, copies]) => Array.from({ length: copies }, () => text)) }
}

/** Whether the journal holds something said that the replay does not. An answer cut off here is not missing from a replay that has it whole. */
export function lacks(replay: readonly TranscriptMessage[], known: readonly TranscriptMessage[]): boolean {
  const has = saidIn(replay)
  const had = saidIn(known.filter((m) => !isPlan(m)))
  const calls = new Set(has.calls)
  if (had.calls.some((call) => !calls.has(call)) || unmatched(had.user, has.user).missing.length > 0) return true
  const { missing, spare } = unmatched(had.assistant, has.assistant)
  return missing.some((text) => {
    const whole = spare.findIndex((s) => s.startsWith(text))
    if (whole !== -1) spare.splice(whole, 1)
    return whole === -1
  })
}
