import type { JSX } from 'react'
import { cleanProjectPath } from '../../../state/playbooksStore'
import { CloseIcon, PlusIcon } from '../../../ui/icons'

const MAX_OFFERED = 8

/** The test ids and the field's id: the editor's own by default, the default projects' in the section. */
export interface ProjectsFieldIds { field: string; chip: string; suggestion: string }

const EDITOR_IDS: ProjectsFieldIds = { field: 'playbook-projects', chip: 'playbook-project-chip', suggestion: 'playbook-project-suggestion' }

/** `projects` with the path typed and not yet added, as Save takes it: typing a path and saving keeps it. */
export function withTypedProject(projects: readonly string[], typed: string): string[] {
  const path = cleanProjectPath(typed)
  return path === '' || projects.includes(path) ? [...projects] : [...projects, path]
}

/**
 * GitLab projects: chips that can be removed, a field for a typed path (Enter or Add), and the
 * known projects not yet chosen as buttons, narrowed by what is typed. The typed text is the
 * caller's, so a Save can add what was typed and not yet added (`withTypedProject`).
 */
export function PlaybookProjectsField(
  { projects, suggestions, typed, onTyped, onChange, label = 'Projects', help, ids = EDITOR_IDS }: {
    projects: readonly string[]; suggestions: readonly string[]
    typed: string; onTyped: (typed: string) => void
    onChange: (projects: string[]) => void
    label?: string; help?: string; ids?: ProjectsFieldIds
  },
): JSX.Element {
  const add = (raw: string): void => {
    const path = cleanProjectPath(raw)
    onTyped('')
    if (path !== '' && !projects.includes(path)) onChange([...projects, path])
  }
  const needle = cleanProjectPath(typed).toLowerCase()
  const offered = suggestions.filter((s) => !projects.includes(s) && s.toLowerCase().includes(needle)).slice(0, MAX_OFFERED)
  return (
    <div className="settings-row playbook-field">
      <label className="settings-label" htmlFor={ids.field}>{label}</label>
      <span className="settings-help">{help ?? 'A project covers all of its worktrees. Pick one Apiary knows, or type its GitLab path.'}</span>
      {projects.length > 0 && (
        <div className="playbook-chips">
          {projects.map((p) => (
            <span key={p} className="playbook-chip" data-testid={`${ids.chip}-${p}`}>
              <span className="playbook-chip-text" title={p}>{p}</span>
              <button
                type="button"
                className="playbook-chip-remove"
                aria-label={`Remove ${p}`}
                onClick={() => { onChange(projects.filter((x) => x !== p)) }}
              >
                <CloseIcon />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="playbook-projects-add">
        <input
          id={ids.field}
          className="search playbook-input"
          data-testid={`${ids.field}-input`}
          placeholder="group/sub/project"
          value={typed}
          onChange={(e) => { onTyped(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(typed) }
          }}
        />
        <button type="button" className="btn" data-testid={`${ids.field}-add`} disabled={cleanProjectPath(typed) === ''} onClick={() => { add(typed) }}>Add</button>
      </div>
      {offered.length > 0 && (
        <div className="playbook-chips">
          {offered.map((s) => (
            <button
              key={s}
              type="button"
              className="playbook-chip playbook-suggestion"
              data-testid={`${ids.suggestion}-${s}`}
              title={s}
              onClick={() => { add(s) }}
            >
              <PlusIcon />
              <span className="playbook-chip-text">{s}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
