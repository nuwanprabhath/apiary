import { type JSX, useState } from 'react'
import { errorMessage } from '@shared/errors'
import { checkPlaybook, PLAYBOOK_LIMITS } from '@shared/playbooks/fillIns'
import { PLAYBOOK_MODE_LABELS, PLAYBOOK_MODES, type PlaybookDraft, type PlaybookListItem, type PlaybookMode } from '@shared/playbooks/types'
import { savePlaybook, useKnownGitlabProjects } from '../../../state/playbooksStore'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'
import { PlaybookProjectsField } from './PlaybookProjectsField'
import { PlaybookTextField } from './PlaybookTextField'

const MODE_HELP: Record<PlaybookMode, string> = {
  follow: 'When the moment comes, the session starts it and shows you that it did.',
  ask: 'When the moment comes, the session asks you before it starts.',
}

/** A new, empty playbook: on, and in no project yet. */
export const EMPTY_DRAFT: PlaybookDraft = { id: null, name: '', when: '', text: '', mode: 'follow', projects: [], enabled: true }

function ModeCards({ mode, onChange }: { mode: PlaybookMode; onChange: (mode: PlaybookMode) => void }): JSX.Element {
  return (
    <div className="playbook-field">
      <span className="settings-field-label" id="playbook-mode-label">Mode</span>
      <div className="playbook-modes" role="radiogroup" aria-labelledby="playbook-mode-label">
        {PLAYBOOK_MODES.map((m) => (
          <label key={m} className="playbook-mode" data-testid={`playbook-mode-${m}`} data-active={m === mode}>
            <input type="radio" className="visually-hidden" name="playbook-mode" value={m} checked={m === mode} onChange={() => { onChange(m) }} />
            <span className="playbook-mode-name">{PLAYBOOK_MODE_LABELS[m]}</span>
            <span className="playbook-mode-help">{MODE_HELP[m]}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

/** An open editor: the playbook as it was opened, as it is now, and whether anything was typed. */
export interface EditorState {
  initial: PlaybookDraft
  draft: PlaybookDraft
  touched: boolean
}

/**
 * One playbook's fields, with its own Save and Cancel: Save calls `savePlaybook` and closes, or
 * shows main's refusal. `checkPlaybook` runs on every change; its sentences show under the fields
 * once something was typed, and Save stays disabled while there are any. Its state is held by the
 * section as an open edit, so `error` is why the dialog's Save could not save it.
 */
export function PlaybookEditor(
  { state, error, playbooks, onChange, onDone }: {
    state: EditorState
    error: string | null
    playbooks: readonly PlaybookListItem[]
    onChange: (state: EditorState) => void
    onDone: () => void
  },
): JSX.Element {
  const { initial, draft, touched } = state
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const known = useKnownGitlabProjects()
  const suggestions = [...new Set([...known, ...playbooks.flatMap((p) => p.projects)])].sort()
  const errors = checkPlaybook(draft, playbooks)
  const isNew = initial.id === null
  const change = (patch: Partial<PlaybookDraft>): void => {
    onChange({ ...state, draft: { ...draft, ...patch }, touched: true })
    setRefusal(null)
  }
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await savePlaybook(draft)
      onDone()
    } catch (e) {
      setRefusal(errorMessage(e))
      setSaving(false)
    }
  }
  const failed = refusal ?? error
  const shown = failed !== null && errors.length === 0 ? [failed] : touched || failed !== null ? errors : []
  return (
    <div className="playbook-editor" data-testid="playbook-editor">
      <div className="playbook-editor-head">
        <h3 className="playbook-editor-title">{isNew ? 'New playbook' : `Edit ${initial.name}`}</h3>
        <div className="playbook-editor-actions">
          <button type="button" className="btn" data-testid="playbook-cancel" onClick={onDone}>Cancel</button>
          <button
            type="button" className="btn primary" data-testid="playbook-save"
            disabled={errors.length > 0 || saving} onClick={() => { void save() }}
          >
            Save playbook
          </button>
        </div>
      </div>
      {shown.length > 0 && (
        <div className="playbook-errors" data-testid="playbook-errors">
          {shown.map((e) => <span key={e} className="settings-help remote-pairing-error">{e}</span>)}
        </div>
      )}
      {isNew && playbooks.length > 0 && (
        <label className="playbook-field">
          <span className="settings-field-label">Copy from…</span>
          <select
            className="theme-model playbook-input"
            data-testid="playbook-copy-from"
            value=""
            onChange={(e) => {
              const from = playbooks.find((p) => p.id === e.target.value)
              if (from !== undefined) change({ when: from.when, text: from.text, mode: from.mode, projects: [...from.projects] })
            }}
          >
            <option value="">Start from nothing</option>
            {playbooks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label className="playbook-field">
        <span className="settings-field-label">Name</span>
        <input
          className="search playbook-input" data-testid="playbook-name" maxLength={PLAYBOOK_LIMITS.name} value={draft.name}
          placeholder="e.g. Review my MR" ref={isNew ? focusAskedFor : undefined}
          onChange={(e) => { change({ name: e.target.value }) }}
        />
      </label>
      <label className="playbook-field">
        <span className="settings-field-label">When</span>
        <input
          className="search playbook-input" data-testid="playbook-when" maxLength={PLAYBOOK_LIMITS.when} value={draft.when}
          placeholder="e.g. Right after creating an MR"
          onChange={(e) => { change({ when: e.target.value }) }}
        />
        <span className="settings-help">The moment it is for, in your words. The session matches its work against it.</span>
      </label>
      <ModeCards mode={draft.mode} onChange={(mode) => { change({ mode }) }} />
      <PlaybookProjectsField projects={draft.projects} suggestions={suggestions} onChange={(projects) => { change({ projects }) }} />
      <PlaybookTextField text={draft.text} onChange={(text) => { change({ text }) }} />
    </div>
  )
}
