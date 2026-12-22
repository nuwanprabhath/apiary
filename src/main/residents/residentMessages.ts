import type { ResidentMessage, ResidentTurnOrigin } from '@shared/domain/residents'
import { isNothingToDo } from '@shared/noteLabels'

/** Origins whose answer the person did not ask for: Apiary's own wakes and notes. */
const SELF_STARTED: readonly ResidentTurnOrigin[] = ['proactive', 'note', 'cycle']

/** How a send differs from the person typing in the popup: what the history shows, and what started the turn. */
export interface SendShape {
  /** The history shows this instead of what claude is sent. */
  shown?: string
  via?: 'slack'
  note?: true
  origin?: ResidentTurnOrigin
  /** A note Apiary raises again by itself after a restart, so it is not kept for one (`KeptNotes`). */
  relisted?: true
  /** Asked as a line held for another turn is about to go: false drops it, as what it rests on (a consent) has gone. */
  still?: () => boolean
}

export interface QuietTrigger { id: string; label: string }

/** The note to hide with the answer: set when a self-started turn opened by a note ended with only "nothing to do" (never for an error text). */
export function quietTrigger(turn: { origin: ResidentTurnOrigin; trigger: QuietTrigger | null }, text: string, errorNote: string | null): QuietTrigger | null {
  return turn.trigger !== null && errorNote === null && SELF_STARTED.includes(turn.origin) && isNothingToDo(text) ? turn.trigger : null
}

/** The turn's answer added to `messages`, and, when it was quiet, its note marked quiet too (`hidden`, to push). */
export function withAnswer(messages: readonly ResidentMessage[], turnMessage: ResidentMessage, text: string, quiet: QuietTrigger | null): { messages: ResidentMessage[]; done: ResidentMessage; hidden: ResidentMessage | null } {
  const done: ResidentMessage = { ...turnMessage, text, at: Date.now(), streaming: false, ...(quiet === null ? {} : { quiet: true as const }) }
  const note = quiet === null ? undefined : messages.find((m) => m.id === quiet.id)
  const hidden = note === undefined ? null : { ...note, quiet: true as const }
  return { messages: [...messages.map((m) => (hidden !== null && m.id === hidden.id ? hidden : m)), done], done, hidden }
}

/** The line the history shows for what was sent: `shown` instead of the text claude gets, marked as Slack's or a note. */
export function sentMessage(id: string, text: string, shape: SendShape, at: number): ResidentMessage {
  return {
    id, role: 'user', text: shape.shown ?? text, at, streaming: false,
    ...(shape.via !== undefined ? { via: shape.via } : {}), ...(shape.note === true ? { note: true as const } : {}),
  }
}
