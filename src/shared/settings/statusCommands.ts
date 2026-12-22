import { splitCommand } from '../commandLine'
import { isRecord } from '../guards'

/** A command the owner lets Regent run by name, exactly as written. */
export interface StatusCommand { name: string; command: string }

export const STATUS_COMMANDS_MAX = 20
const COMMAND_MAX = 500
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
const LINE_BREAK_RE = /[\p{Cc}\p{Zl}\p{Zp}]/u

/** What is wrong with a status command, as a sentence for the settings field, or null. `taken` holds the names in use. */
export function statusCommandProblem({ name, command }: StatusCommand, taken: readonly string[]): string | null {
  if (!NAME_RE.test(name)) return 'A name is 1 to 40 lower-case letters, digits and dashes, and starts with a letter or digit.'
  if (taken.includes(name)) return `There is already a command named ${name}.`
  if (command.length > COMMAND_MAX) return `A command is at most ${String(COMMAND_MAX)} characters.`
  if (LINE_BREAK_RE.test(command.replaceAll('\t', ' '))) return 'A command is one line.'
  const split = splitCommand(command)
  return 'problem' in split ? split.problem : null
}

/** The valid entries of a stored list, the first of each name, up to the limit. */
export function loadStatusCommands(raw: unknown): StatusCommand[] {
  const kept: StatusCommand[] = []
  for (const v of Array.isArray(raw) ? raw : []) {
    if (kept.length === STATUS_COMMANDS_MAX) break
    if (!isRecord(v) || typeof v.name !== 'string' || typeof v.command !== 'string') continue
    const entry = { name: v.name, command: v.command }
    if (statusCommandProblem(entry, kept.map((c) => c.name)) === null) kept.push(entry)
  }
  return kept
}

export const isStatusCommands = (v: unknown): v is StatusCommand[] => Array.isArray(v) && loadStatusCommands(v).length === v.length
