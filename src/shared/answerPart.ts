/** Which part of a long answer a tool call wants; null for each that was not given. */
export interface AnswerPart {
  fromLine: number | null
  search: string | null
  /** Keep only these keys of a JSON answer, wherever they are in it. */
  fields: string[] | null
}

export const WHOLE_ANSWER: Readonly<AnswerPart> = { fromLine: null, search: null, fields: null }
