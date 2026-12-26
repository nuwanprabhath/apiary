/** A replay's tool calls under the ids the journal has for them: an agent may name a call otherwise when it is read back. Pure. */
import type { TranscriptBlock, TranscriptMessage } from '@shared/domain/transcript'

type Call = Extract<TranscriptBlock, { type: 'tool_use' }>
/** What the person asked, and all that came of it; null for what stands before the first question. */
interface Exchange { asked: string | null; messages: TranscriptMessage[] }

/** The text of a message the person sent; null for any other. */
function askedIn(m: TranscriptMessage): string | null {
  if (m.role !== 'user') return null
  const text = m.blocks.flatMap((b) => (b.type !== 'tool_result' && 'text' in b ? [b.text.trim()] : [])).join('\n')
  return text === '' ? null : text
}

function exchanges(messages: readonly TranscriptMessage[]): Exchange[] {
  let last: Exchange = { asked: null, messages: [] }
  const all = [last]
  for (const m of messages) {
    const asked = askedIn(m)
    if (asked === null) last.messages.push(m)
    else all.push(last = { asked, messages: [m] })
  }
  return all
}

const callsOf = (messages: readonly TranscriptMessage[]): Call[] => messages.flatMap((m) => m.blocks.filter((b) => b.type === 'tool_use'))

type Sign = (a: Call, b: Call) => boolean
const sameInput: Sign = (a, b) => a.name === b.name && JSON.stringify(a.input) === JSON.stringify(b.input)
const sameName: Sign = (a, b) => a.name === b.name
const sameId: Sign = (a, b) => a.id === b.id && a.name === b.name

/** Which known call each replayed one is. A known call is taken once. */
class Pairs {
  readonly ids = new Map<Call, string>()
  private readonly taken = new Set<Call>()

  add(replayed: readonly Call[], known: readonly Call[], same: Sign): void {
    for (const call of replayed) {
      if (this.ids.has(call)) continue
      const match = known.find((k) => !this.taken.has(k) && same(call, k))
      if (match === undefined) continue
      this.taken.add(match)
      this.ids.set(call, match.id)
    }
  }
}

function pairsOf(replay: readonly TranscriptMessage[], known: readonly TranscriptMessage[]): Pairs {
  const pairs = new Pairs()
  const [all, held] = [callsOf(replay), callsOf(known)]
  pairs.add(all, held, (a, b) => sameId(a, b) && sameInput(a, b))
  // Then by what they are, within the answer to one question.
  const exchangesHeld = exchanges(known)
  let from = 0
  for (const exchange of exchanges(replay)) {
    const at = exchangesHeld.findIndex((h, i) => i >= from && h.asked === exchange.asked)
    const match = exchangesHeld[at]
    if (match === undefined) continue
    from = at + 1
    for (const same of [sameInput, sameName]) pairs.add(callsOf(exchange.messages), callsOf(match.messages), same)
  }
  pairs.add(all, held, sameId)
  return pairs
}

/** What the replay has and the journal does not keeps its id, unless the journal has that for something else. */
export function underKnownIds(replay: readonly TranscriptMessage[], known: readonly TranscriptMessage[]): TranscriptMessage[] {
  const { ids } = pairsOf(replay, known)
  const uuids = new Set(known.map((m) => m.uuid))
  const callIds = new Set(callsOf(known).map((c) => c.id))
  const unused = (id: string, of: ReadonlySet<string>): string => (of.has(id) ? unused(`${id}~`, of) : id)
  const named = new Map(callsOf(replay).map((c) => [c.id, ids.get(c) ?? unused(c.id, callIds)]))
  return replay.map((m) => ({
    ...m, uuid: unused(m.uuid, uuids),
    blocks: m.blocks.map((b) => {
      if (b.type === 'tool_use') return { ...b, id: named.get(b.id) ?? b.id }
      return b.type === 'tool_result' ? { ...b, toolUseId: named.get(b.toolUseId) ?? b.toolUseId } : b
    }),
  }))
}
