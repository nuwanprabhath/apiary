/** The note Apiary sends a session it carries on after a restart: how it opens, and how a person sees it. */
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from './text'

export const CARRY_ON_UPDATE = '[Apiary update]'
export const CARRY_ON_RESTART = '[Apiary restart]'

const FENCED = new RegExp(`(\\()?${UNTRUSTED_OPEN} (.*?) ${UNTRUSTED_CLOSE}`, 'g')

/** `text` as a markdown code span, fenced by more backticks than it holds. */
function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = '`'.repeat(longest + 1)
  return `${ticks} ${text} ${ticks}`
}

/**
 * The note as markdown for a person: the fences, which tell Claude what not to take as instructions,
 * come off, a command (in brackets) is code, and other outside text keeps its own characters. Any
 * other text comes back unchanged.
 */
export function carryOnNoteShown(text: string): string {
  if (!text.startsWith(CARRY_ON_UPDATE) && !text.startsWith(CARRY_ON_RESTART)) return text
  return text.replace(FENCED, (_match, bracket: string | undefined, body: string) =>
    (bracket === undefined ? body.replace(/[\\`*_~[\]<#|]/g, '\\$&') : `(${codeSpan(body)}`))
}
