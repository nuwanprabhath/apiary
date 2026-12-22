import type { ResidentMessage, ResidentTurnOrigin } from '@shared/domain/residents'
import { agentTime, DAY_MS } from '@shared/time'
import type { QuietTrigger, SendShape } from './residentMessages'
import { stricter } from './turnOrigins'

/** Who a turn is for: a person, Apiary's own notes and cycles, or Regent's own wake. A guarded resident's turns are never of two classes. */
type TurnClass = 'person' | 'automatic' | 'proactive'

export function turnClass(origin: ResidentTurnOrigin): TurnClass {
  if (origin === 'proactive') return 'proactive'
  return origin === 'user' || origin === 'slack' ? 'person' : 'automatic'
}

/** One line for a resident's claude, from the moment it is sent until claude has it. */
export interface HeldLine {
  /** The history message that shows it. */
  id: string
  text: string
  origin: ResidentTurnOrigin
  /** What its turn says it is doing until claude's first output; null for nothing. */
  doing: string | null
  /** The note to hide with an answer that found nothing to do. */
  trigger: QuietTrigger | null
  /** When it was first sent (epoch ms). */
  at: number
  /** News Apiary told it: still worth telling after the claude it was written for has gone. */
  note: boolean
  /** Written to the space's file until claude takes it in, so a restart of Apiary does not lose it (`KeptNotes`). */
  kept: boolean
  /** A claude or an Apiary has gone since it was sent, so claude is told when it was raised. */
  late: boolean
  /** It starts no claude: it goes when one is up. */
  parked: boolean
  /** As in `SendShape`. */
  still: () => boolean
  /** Whether claude was given it. The first call is the answer. */
  settle: (given: boolean) => void
}

/** The line for a message just sent, which the history shows as `sent`. */
export function heldLine(sent: ResidentMessage, text: string, doing: string | null, shape: SendShape, settle: (given: boolean) => void): HeldLine {
  const origin = shape.origin ?? 'user'
  const note = shape.note === true
  return {
    id: sent.id, text, origin, doing, trigger: note ? { id: sent.id, label: sent.text } : null, at: sent.at,
    note, kept: note && origin === 'note' && shape.relisted !== true, late: false, parked: false, still: shape.still ?? (() => true), settle,
  }
}

/** A note nobody could be given for this long is no news any more. */
export const NOTE_KEPT_MS = DAY_MS
/** The most text of several lines written as one message: many long notes at once would overflow claude's context. */
const BATCH_MAX = 60_000
const BETWEEN = '\n\n'

const isCommand = (l: HeldLine): boolean => l.text.trimStart().startsWith('/')

/** What claude is sent for a line; a late note says when it was raised, on a line before its own first one. */
const wordsOf = (l: HeldLine): string => (l.late && l.note ? `[Raised ${agentTime(l.at)}, delivered late]\n${l.text}` : l.text)

export const batchText = (batch: readonly HeldLine[]): string => batch.map(wordsOf).join(BETWEEN)

/** The strictest origin among `batch`, which is never empty. */
export const batchOrigin = (batch: readonly HeldLine[]): ResidentTurnOrigin =>
  batch.reduce<ResidentTurnOrigin>((o, l) => stricter(o, l.origin), batch[0]?.origin ?? 'proactive')

/**
 * The lines that go to claude next, as one message: a person's before any other, else those of the oldest
 * line's class, in order. A local command goes alone, or claude would read it as words. Null when nothing
 * waits, or when all that waits is parked and no claude is `up`.
 */
export function nextBatch(waiting: readonly HeldLine[], up: boolean): HeldLine[] | null {
  if (!up && waiting.every((l) => l.parked)) return null
  const first = waiting.find((l) => turnClass(l.origin) === 'person') ?? waiting[0]
  if (first === undefined) return null
  const batch = [first]
  if (isCommand(first)) return batch
  let size = wordsOf(first).length
  for (const l of waiting) {
    if (l === first || turnClass(l.origin) !== turnClass(first.origin)) continue
    size += BETWEEN.length + wordsOf(l).length
    if (isCommand(l) || size > BATCH_MAX) break
    batch.push(l)
  }
  return batch
}
