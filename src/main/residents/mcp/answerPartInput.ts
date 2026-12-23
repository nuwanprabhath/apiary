import { ANSWER_PART_MAX, type AnswerPart } from '@shared/answerPart'
import { intIn, text } from './toolKit'

const CHARS_MIN = 500
const LINE_NUMBER_MAX = 10_000_000
const FIELDS_MAX = 20
const FIELD_RE = /^[\w-]{1,60}$/

export const ANSWER_PART_KEYS = ['fromLine', 'search', 'fields', 'maxChars'] as const

/** The arguments that read part of a long answer, for a tool's `parse`: the part, or what is wrong with it. */
export function parseAnswerPart(a: Record<string, unknown>): AnswerPart | string {
  const fromLine = a.fromLine === undefined ? null : intIn(a.fromLine, 1, LINE_NUMBER_MAX)
  if (a.fromLine !== undefined && fromLine === null) return 'fromLine is a line number, 1 or more.'
  const search = a.search === undefined ? null : text(a.search, 200)
  if (a.search !== undefined && search === null) return 'search is 1 to 200 characters to look for, as plain text.'
  const maxChars = a.maxChars === undefined ? null : intIn(a.maxChars, CHARS_MIN, ANSWER_PART_MAX)
  if (a.maxChars !== undefined && maxChars === null) return `maxChars is a number of characters, ${String(CHARS_MIN)} to ${String(ANSWER_PART_MAX)}.`
  if (a.fields === undefined) return { fromLine, search, fields: null, maxChars }
  const fields = Array.isArray(a.fields) ? a.fields.filter((f): f is string => typeof f === 'string' && FIELD_RE.test(f)) : []
  if (!Array.isArray(a.fields) || fields.length === 0 || fields.length !== a.fields.length || fields.length > FIELDS_MAX) {
    return `fields is a list of 1 to ${String(FIELDS_MAX)} key names, such as ["name", "status"]: single names, not paths; each is kept wherever it is in the JSON.`
  }
  return { fromLine, search, fields, maxChars }
}

/** Their schema; `where` says what the lines and keys are of, for each tool. */
export const answerPartSchema = (where: { fromLine: string; search: string; fields: string }): Record<string, object> => ({
  fromLine: { type: 'number', description: `Start at this line of ${where.fromLine} (one entry to a line).` },
  search: { type: 'string', description: `Only the lines holding this text (any case), numbered, with two lines around each.${where.search}` },
  fields: { type: 'array', items: { type: 'string' }, description: `Only these keys of ${where.fields}, wherever they are in it, such as ["id", "name", "status"].` },
  maxChars: { type: 'number', description: 'Give at most this many characters, in whole lines, and say which line to read on from with fromLine. Use it when long answers reach you shortened.' },
})
