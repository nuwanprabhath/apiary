import { type JSX, useState } from 'react'
import { cleanProjectPath } from '../../../state/playbooksStore'
import { CloseIcon, PlusIcon } from '../../../ui/icons'

const MAX_OFFERED = 8


/**
 * The GitLab projects a playbook is turned on in: chips that can be removed, a field for a typed
 * path (Enter or Add), and the known projects not yet chosen as buttons, narrowed by what is typed.
 */
export function PlaybookProjectsField(
  { projects, suggestions, onChange }: { projects: readonly string[]; suggestions: readonly string[]; onChange: (projects: string[]) => void },
): JSX.Element {
  const [typed, setTyped] = useState('')
  const add = (raw: string): void => {
    const path = cleanProjectPath(raw)
    setTyped('')
    if (path !== '' && !projects.includes(path)) onChange([...projects, path])
  }
  const needle = cleanProjectPath(typed).toLowerCase()
  const offered = suggestions.filter((s) => !projects.includes(s) && s.toLowerCase().includes(needle)).slice(0, MAX_OFFERED)
  return (
    <div className="playbook-field">
      <label className="settings-field-label" htmlFor="playbook-projects">Projects</label>
      {projects.length > 0 && (
        <div className="playbook-chips">
          {projects.map((p) => (
            <span key={p} className="playbook-chip" data-testid={`playbook-project-chip-${p}`}>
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
          id="playbook-projects"
          className="search playbook-input"
          data-testid="playbook-projects-input"
          placeholder="group/sub/project"
          value={typed}
          onChange={(e) => { setTyped(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(typed) }
          }}
        />
        <button type="button" className="btn" data-testid="playbook-projects-add" disabled={cleanProjectPath(typed) === ''} onClick={() => { add(typed) }}>Add</button>
      </div>
      {offered.length > 0 && (
        <div className="playbook-chips">
          {offered.map((s) => (
            <button
              key={s}
              type="button"
              className="playbook-chip playbook-suggestion"
              data-testid={`playbook-project-suggestion-${s}`}
              title={s}
              onClick={() => { add(s) }}
            >
              <PlusIcon />
              <span className="playbook-chip-text">{s}</span>
            </button>
          ))}
        </div>
      )}
      <span className="settings-help">A project covers all of its worktrees. Pick one Apiary knows, or type its GitLab path.</span>
    </div>
  )
}
