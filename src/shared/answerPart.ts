/** Which part of a long answer a tool call wants; null for each that was not given. */
export interface AnswerPart {
  fromLine: number | null
  search: string | null
  /** Keep only these keys of a JSON answer, wherever they are in it. */
  fields: string[] | null
  /** The most characters to give at once. */
  maxChars: number | null
}

/** The most characters of an answer any call gives. */
export const ANSWER_PART_MAX = 20_000

export const WHOLE_ANSWER: Readonly<AnswerPart> = { fromLine: null, search: null, fields: null, maxChars: null }

/** Starts every refusal of a part asked for wrongly (a key that is not there, a line past the end): the read itself was allowed. */
export const WRONG_PART = 'That part cannot be read: '
