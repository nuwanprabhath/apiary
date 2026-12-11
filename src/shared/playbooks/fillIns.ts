import type { Playbook, PlaybookDraft } from './types'
import { PLAYBOOK_MODES } from './types'

export const PLAYBOOK_LIMITS = { name: 60, when: 200, text: 8000, fillIns: 10 } as const

/** A `{{name}}` or `{{name: default}}` in a playbook's text. */
export interface FillIn {
  name: string
  default: string | null
}

const FILL_IN = /\{\{\s*([a-z0-9_-]+)\s*(?::([^{}]*))?\}\}/g
const ANY_OPEN = /\{\{([^}]*)(\}\})?/g

/** The distinct fill-ins in `text`, in the order they first appear; the first default given wins. */
export function parseFillIns(text: string): FillIn[] {
  const found = new Map<string, FillIn>()
  for (const m of text.matchAll(FILL_IN)) {
    const name = m[1] ?? ''
    const given = m[2]?.trim()
    const existing = found.get(name)
    if (existing === undefined) found.set(name, { name, default: given === undefined || given === '' ? null : given })
    else if (existing.default === null && given !== undefined && given !== '') existing.default = given
  }
  return [...found.values()]
}

/**
 * What is wrong with a draft, as sentences for the editor; empty when it can be saved. A draft with
 * no projects of its own uses `defaultProjects`, so it is refused only when there are none either.
 */
export function checkPlaybook(draft: PlaybookDraft, others: readonly Pick<Playbook, 'id' | 'name'>[], defaultProjects: readonly string[] = []): string[] {
  const errors: string[] = []
  const name = draft.name.trim()
  if (name === '') errors.push('Give it a name.')
  else if (name.length > PLAYBOOK_LIMITS.name) errors.push(`Keep the name to ${String(PLAYBOOK_LIMITS.name)} characters.`)
  else if (others.some((o) => o.id !== draft.id && o.name.trim().toLowerCase() === name.toLowerCase())) errors.push(`Another playbook is already called "${name}".`)
  const when = draft.when.trim()
  if (when === '') errors.push('Say when it applies.')
  else if (when.length > PLAYBOOK_LIMITS.when) errors.push(`Keep "when" to ${String(PLAYBOOK_LIMITS.when)} characters.`)
  if (draft.text.trim() === '') errors.push('Write the instructions.')
  else if (draft.text.length > PLAYBOOK_LIMITS.text) errors.push(`Keep the instructions to ${String(PLAYBOOK_LIMITS.text)} characters.`)
  for (const m of draft.text.matchAll(ANY_OPEN)) {
    if (m[2] === undefined) { errors.push('A "{{" is never closed with "}}".'); break }
    const inner = (m[1] ?? '').split(':')[0]?.trim() ?? ''
    if (!/^[a-z0-9_-]+$/.test(inner)) { errors.push(`"{{${inner}}}" is not a fill-in name: use lowercase letters, digits, "-" and "_".`); break }
  }
  if (parseFillIns(draft.text).length > PLAYBOOK_LIMITS.fillIns) errors.push(`Use at most ${String(PLAYBOOK_LIMITS.fillIns)} different fill-ins.`)
  if (!PLAYBOOK_MODES.includes(draft.mode)) errors.push('Choose a mode.')
  if (draft.projects.length === 0 && defaultProjects.length === 0) errors.push('Pick a project, or set default projects above: a playbook applies only in its projects.')
  return errors
}

/** The value each fill-in starts with in the form: the last one given, else its default, else empty. */
export function formDefaults(p: Pick<Playbook, 'text' | 'fillIns'>): Record<string, string> {
  return Object.fromEntries(parseFillIns(p.text).map((f) => [f.name, p.fillIns[f.name] ?? f.default ?? '']))
}

/** The text with every fill-in replaced: the value given, else its default, else empty. */
export function fillText(text: string, values: Record<string, string>): string {
  return text.replace(FILL_IN, (_all, name: string, given: string | undefined) => values[name] ?? given?.trim() ?? '')
}
