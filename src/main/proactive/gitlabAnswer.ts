import type { AnswerPart } from '@shared/answerPart'
import { isRecord } from '@shared/guards'
import { partOfAnswer } from './answerPart'

/** A CI variable's value can be a secret, and the names are what a check needs. */
export function hideVariableValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideVariableValues)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'variables' && Array.isArray(v)
    ? v.map((x: unknown) => (isRecord(x) && 'value' in x ? { ...x, value: '(hidden)' } : x))
    : hideVariableValues(v)]))
}

/** The part of a GitLab answer (text, or JSON already read) that was asked for. */
export const gitlabAnswer = (read: unknown, ask: AnswerPart, keepEnd: boolean): string =>
  partOfAnswer(read, ask, { keepEnd, alsoTry: ', or ask for less with per_page and page' })
