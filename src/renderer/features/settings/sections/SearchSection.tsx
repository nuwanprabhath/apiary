import type { JSX } from 'react'
import type { AppSettingsPayload } from '@shared/api'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'

/**
 * The indexed/notesIndexed/rebuilding state is owned by the dialog shell, not this section, even
 * though only this section shows it: the shell also loads it once on open and re-reads it on every
 * tree change for the dialog's whole life (see SettingsDialog.tsx), and scoping that to this
 * component's own mount would refetch every time this tab is revisited instead of only once —
 * a behaviour change the registry split is not meant to make.
 */
export function SearchSection(
  { draft, patch, indexed, notesIndexed, rebuilding, onRebuild }: {
    draft: AppSettingsPayload
    patch: (fields: Partial<AppSettingsPayload>) => void
    indexed: number | null
    notesIndexed: number
    rebuilding: boolean
    onRebuild: () => void
  },
): JSX.Element {
  return (
    <>
      <SettingGroup>
        <CheckboxSetting
          testId="setting-search-chat-content"
          checked={draft.searchChatContent}
          onChange={(checked) => { patch({ searchChatContent: checked }) }}
          label="Search inside conversations"
          help="Matches what was said in a session (ticket numbers, branch names, pipeline ids, any phrase), not just its title. Off searches titles alone and stops updating the index."
        />
        <CheckboxSetting
          testId="setting-search-session-notes"
          checked={draft.searchSessionNotes}
          onChange={(checked) => { patch({ searchSessionNotes: checked }) }}
          label="Search session notes"
          help="Matches the notes you write on sessions too. Off empties the note index; the notes are kept and still show when you hover a session."
        />
      </SettingGroup>
      <SettingGroup title="Index">
        <SettingRow
          label={(
            <span data-testid="search-index-status">
              {indexed === null
                ? 'The index is not available.'
                : `${String(indexed)} ${indexed === 1 ? 'session' : 'sessions'} indexed.`}
            </span>
          )}
          help={(
            <>
              <span data-testid="search-note-status">{`${String(notesIndexed)} ${notesIndexed === 1 ? 'note' : 'notes'} indexed.`}</span>
              {' '}Apiary keeps this up to date on its own, reading only what has changed. Rebuild it if results look stale.
            </>
          )}
          control={(
            <button
              className="btn"
              data-testid="search-rebuild"
              disabled={rebuilding || (!draft.searchChatContent && !draft.searchSessionNotes)}
              onClick={onRebuild}
            >
              {rebuilding ? 'Rebuilding…' : 'Rebuild index'}
            </button>
          )}
        />
      </SettingGroup>
    </>
  )
}
