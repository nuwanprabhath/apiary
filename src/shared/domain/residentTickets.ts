import { isFiniteNumber, isRecord } from '../guards'

/** One ticket in a resident's ranked list (`tka list --json`). tka leaves a field it does not know null. */
export interface TicketRow {
  /** The digest's number ("1.2"); null for a backlogged ticket. */
  number: string | null
  iid: number
  title: string
  url: string | null
  pool: string | null
  type: string | null
  size: string | null
  why: string[]
  /** The user's own note, kept on this computer. */
  note: string | null
  backlog: boolean
}

export interface TicketSection {
  id: string
  title: string
  rows: TicketRow[]
  /** Tickets that would be in this section but for the user's backlog. */
  backlogged: TicketRow[]
}

export interface TicketList {
  sections: TicketSection[]
}

export type TicketAction =
  | { iid: number; kind: 'note'; text: string }
  | { iid: number; kind: 'clearNote' | 'backlog' | 'unbacklog' }

export const TICKET_NOTE_MAX = 2000
const TICKET_IID_MAX = 1_000_000_000

const isStringOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string'

function isTicketIid(v: unknown): v is number {
  return isFiniteNumber(v) && Number.isInteger(v) && v > 0 && v <= TICKET_IID_MAX
}

function isTicketRow(v: unknown): v is TicketRow {
  return isRecord(v) && isStringOrNull(v.number) && isTicketIid(v.iid) && typeof v.title === 'string'
    && isStringOrNull(v.url) && isStringOrNull(v.pool) && isStringOrNull(v.type) && isStringOrNull(v.size)
    && Array.isArray(v.why) && v.why.every((w) => typeof w === 'string')
    && isStringOrNull(v.note) && typeof v.backlog === 'boolean'
}

function isTicketSection(v: unknown): v is TicketSection {
  return isRecord(v) && typeof v.id === 'string' && typeof v.title === 'string'
    && Array.isArray(v.rows) && v.rows.every(isTicketRow)
    && Array.isArray(v.backlogged) && v.backlogged.every(isTicketRow)
}

export function isTicketList(v: unknown): v is TicketList {
  return isRecord(v) && Array.isArray(v.sections) && v.sections.every(isTicketSection)
}

/** A note's text: some non-blank text, at most `TICKET_NOTE_MAX` characters, no NUL (it goes to tka as one argv element). */
function isTicketNoteText(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length >= 1 && v.length <= TICKET_NOTE_MAX && !v.includes('\u0000')
}

export function isTicketAction(v: unknown): v is TicketAction {
  if (!isRecord(v) || !isTicketIid(v.iid)) return false
  if (v.kind === 'note') return isTicketNoteText(v.text)
  return v.kind === 'clearNote' || v.kind === 'backlog' || v.kind === 'unbacklog'
}
