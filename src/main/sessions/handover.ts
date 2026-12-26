/**
 * Apiary's own note for another agent to carry a session on: made at once from the transcript, on
 * this machine, with no model and no process.
 */
import { HANDOVER_CLOSING_LINE, HANDOVER_MAX_CHARS, type HandoverDraft } from '@shared/domain/provider'
import { squash } from '@shared/text'
import { firstRequest, forEachSaidFromEnd, type Said } from './handoverRead'

export const FIRST_REQUEST_MAX_CHARS = 4000
/** All the earlier requests of a conversation too long to carry whole, and each of them. */
const EARLIER_MAX_CHARS = 20_000
const REQUEST_MAX_CHARS = 400
/** A message cut at its start is worth having only from this length on. */
const PART_MIN_CHARS = 500
/** The old agent's own note, before the conversation. */
const NOTE_MAX_CHARS = 20_000
/** What a message costs beside its words: who said it, and the lines between. */
const ENTRY_EXTRA_CHARS = 24
const HEADING_CHARS = 400
/** Ends every note, so the new agent does not start work before the person speaks. */
export const CLOSING_LINE = HANDOVER_CLOSING_LINE
export const MISSING_TERMINAL_TEXT = 'What was said in the terminal may be missing from this note.'

export interface HandoverInput {
  file: string
  /** The name of the provider the conversation was with. */
  from: string
  title: string | null
  folder: string
  branch: string | null
  /** What the store has as the first request, for a file whose start does not hold it. */
  firstPrompt: string | null
  /** `file` lacks what was said in a terminal, which could not be read. */
  terminalMissing: boolean
}

const cutTo = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)
const shortened = (request: string): string => `- ${cutTo(squash(request), REQUEST_MAX_CHARS)}`

interface NewestSaid {
  /** Newest first. The last one is past the room asked for, unless `whole`. */
  messages: Said[]
  /** The requests before those, shortened, newest first. */
  requests: string[]
  /** Nothing was said before `messages`. */
  whole: boolean
}

function newestSaid(file: string, room: number): NewestSaid {
  const tail: NewestSaid = { messages: [], requests: [], whole: true }
  let used = 0
  let requestsUsed = 0
  const reachedStart = forEachSaidFromEnd(file, ({ role, text }) => {
    if (tail.whole) {
      // A note this conversation was itself started with ends with the line that ends this one.
      const said = { role, text: text.replace(CLOSING_LINE, '').trimEnd() }
      used += said.text.length + ENTRY_EXTRA_CHARS
      tail.messages.push(said)
      tail.whole = used <= room
    } else if (role === 'user') {
      const line = shortened(text)
      requestsUsed += line.length + 1
      tail.requests.push(line)
    }
    return requestsUsed < EARLIER_MAX_CHARS
  })
  tail.whole &&= reachedStart
  return tail
}

/** The newest of `messages` that fit `room`, the oldest of them cut at its start; and the requests among the rest, shortened. */
function split(messages: readonly Said[], from: string, room: number): { newest: string[]; requests: string[] } {
  const newest: string[] = []
  const requests: string[] = []
  let left = room
  for (const { role, text } of messages) {
    const name = role === 'user' ? 'User' : from
    const cost = text.length + ENTRY_EXTRA_CHARS
    if (cost <= left) newest.push(`${name}: ${text}`)
    else {
      if (left >= PART_MIN_CHARS) newest.push(`${name}: …${text.slice(text.length - (left - ENTRY_EXTRA_CHARS))}`)
      if (role === 'user') requests.push(shortened(text))
    }
    left = cost <= left ? left - cost : 0
  }
  return { newest, requests }
}

/** The conversation for the note, in at most `room` characters: all of it, or the newest messages after every earlier request, shortened. */
function conversation({ file, from, firstPrompt }: HandoverInput, room: number): { parts: string[]; carried: HandoverDraft['carried'] } {
  const tail = newestSaid(file, room - HEADING_CHARS)
  if (tail.messages.length === 0) return { parts: [], carried: null }
  if (tail.whole) return { parts: ['The whole conversation:', ...split(tail.messages, from, room).newest.reverse()], carried: 'whole' }
  const { newest, requests } = split(tail.messages, from, room - EARLIER_MAX_CHARS - FIRST_REQUEST_MAX_CHARS - HEADING_CHARS)
  const earlier: string[] = []
  let used = 0
  for (const line of [...requests, ...tail.requests]) {
    used += line.length + 1
    if (used > EARLIER_MAX_CHARS) break
    earlier.push(line)
  }
  const first = firstRequest(file) ?? firstPrompt
  if (first !== null && earlier.at(-1) === shortened(first)) earlier.pop()
  return {
    parts: [
      'The conversation was too long to carry whole, so its older part is shortened.',
      ...(first === null ? [] : [`First request:\n${cutTo(first, FIRST_REQUEST_MAX_CHARS)}`]),
      ...(earlier.length === 0 ? [] : [`Requests after that, shortened:\n${earlier.reverse().join('\n')}`]),
      'The newest messages:', ...newest.reverse(),
    ],
    carried: 'shortened',
  }
}

/** The note: where the work is, what the old agent wrote about it (null when it wrote nothing), and the conversation. */
export function draftHandover(input: HandoverInput, written: string | null = null): Pick<HandoverDraft, 'text' | 'carried'> {
  const opening = [
    `This work was started with ${input.from}. Here is where it stands.`,
    [
      ...(input.title === null ? [] : [`Title: ${input.title}`]),
      `Folder: ${input.folder}`,
      ...(input.branch === null ? [] : [`Branch: ${input.branch}`]),
    ].join('\n'),
    ...(written === null ? [] : [cutTo(written, NOTE_MAX_CHARS)]),
  ]
  const ending = [...(input.terminalMissing ? [MISSING_TERMINAL_TEXT] : []), CLOSING_LINE]
  const { parts, carried } = conversation(input, HANDOVER_MAX_CHARS - [...opening, ...ending].join('\n\n').length - 2)
  if (carried === null && written === null && !input.terminalMissing) return { text: '', carried }
  return { text: [...opening, ...parts, ...ending].join('\n\n'), carried }
}
