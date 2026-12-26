import type { JSX } from 'react'
import type { WorktreeCreateOptions } from '@shared/domain/git'
import { focusAskedFor } from '../../ui/focusUnlessTyping'
import { NameText } from '../../ui/NameText'

interface Props {
  name: string
  options: WorktreeCreateOptions | null
  /** Why the typed folder name is unusable, or null. */
  nameProblem: string | null
  onName: (name: string) => void
  onNext: () => void
  onClose: () => void
  /** The typed name is a worktree that already exists: open it instead. */
  onOpenSameName?: () => void
  /** Pick from the worktrees the sidebar does not list. */
  onOpenExisting: () => void
  /** The name of the agent the session would start with. */
  agent?: string
}

/** The first step of the new-worktree dialog: the folder name. */
export function WorktreeNameStep({ name, options, nameProblem, agent = 'Claude', onName, onNext, onClose, onOpenSameName, onOpenExisting }: Props): JSX.Element {
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (nameProblem === null && options !== null) onNext() }}
    >
      <input
        className="search"
        data-testid="new-worktree-name"
        placeholder="Folder name, e.g. species-list"
        value={name}
        ref={focusAskedFor}
        onChange={(e) => { onName(e.target.value) }}
      />
      <p className="new-worktree-hint" data-testid="new-worktree-location">
        {options === null
          ? 'Reading the repository…'
          : name.trim() !== '' && nameProblem !== null
            ? nameProblem
            : <>Created in <NameText text={`${options.parentDir}/${name.trim()}`} /></>}
        {onOpenSameName !== undefined && (
          <>
            {' '}
            <button type="button" className="new-worktree-open-same" data-testid="new-worktree-open-same" onClick={onOpenSameName}>
              Open it and start {agent} there
            </button>
          </>
        )}
      </p>
      <div className="modal-actions">
        <button type="button" className="btn new-worktree-open-existing" data-testid="new-worktree-open-existing" onClick={onOpenExisting}>
          Open existing…
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button
          type="submit"
          className="btn primary"
          data-testid="new-worktree-next"
          disabled={options === null || nameProblem !== null}
        >
          Next
        </button>
      </div>
    </form>
  )
}
