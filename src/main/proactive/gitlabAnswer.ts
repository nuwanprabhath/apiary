import type { AnswerPart } from '@shared/answerPart'
import { isRecord } from '@shared/guards'
import { partOfAnswer } from './answerPart'

const HIDDEN = '(hidden)'
/** A project's own details hold these: a token that registers runners, and a mirror's address, which can carry a login. */
const SECRET_FIELDS: ReadonlySet<string> = new Set(['runners_token', 'import_url'])

function withoutSecret(key: string, value: unknown): unknown {
  if (SECRET_FIELDS.has(key) && value !== null) return HIDDEN
  if (key !== 'variables' || !Array.isArray(value)) return hideSecrets(value)
  return value.map((x: unknown) => (isRecord(x) && 'value' in x ? { ...x, value: HIDDEN } : x))
}

/** What can be a secret in an answer is hidden, its name kept: a check needs the names of CI variables, not their values. */
export function hideSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideSecrets)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutSecret(k, v)]))
}

export const gitlabAnswer = (read: unknown, ask: AnswerPart, keepEnd: boolean): string =>
  partOfAnswer(read, ask, { keepEnd, alsoTry: ', or ask for less with per_page and page' })
