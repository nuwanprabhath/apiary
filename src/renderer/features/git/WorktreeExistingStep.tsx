import { type JSX, useRef } from 'react'
import type { FolderWorktree } from '@shared/domain/git'
import { lastPathSegment, tooltip } from '@shared/text'
import { BRANCH_ROW_SELECTOR } from './branchRows'
import { useRovingList } from '../../ui/useRovingList'
import { focusAskedFor } from '../../ui/focusUnlessTyping'

interface Props {
  /** The worktrees the sidebar does not list yet; null while git is read. */
  worktrees: FolderWorktree[] | null
  /** How many worktrees the repository has besides this folder, listed or not. */
  total: number
  query: string
  busy: boolean
  onQuery: (query: string) => void
  onPick: (path: string) => void
  onBack: () => void
}

/** Worktrees made outside Apiary (or whose sessions are gone): pick one to list it and start Claude there. */
export function WorktreeExistingStep({ worktrees, total, query, busy, onQuery, onPick, onBack }: Props): JSX.Element {
  const listRef = useRef<HTMLUListElement | null>(null)
  const rows = useRovingList(listRef, { itemSelector: BRANCH_ROW_SELECTOR, wrap: true })
  const q = query.trim().toLowerCase()
  const shown = (worktrees ?? []).filter((w) => `${w.path}\n${w.branch ?? ''}`.toLowerCase().includes(q))
  return (
    <>
      <input
        className="search"
        data-testid="existing-worktree-search"
        placeholder="Filter by folder or branch"
        value={query}
        ref={focusAskedFor}
        onChange={(e) => { onQuery(e.target.value) }}
        onKeyDown={rows.onKeyDown}
      />
      <ul ref={listRef} className="branch-switcher-list" onKeyDown={rows.onKeyDown} data-testid="existing-worktree-list">
        {worktrees === null && <li className="branch-switcher-section-label">Reading the repository…</li>}
        {worktrees !== null && worktrees.length === 0 && (
          <li className="branch-switcher-section-label" data-testid="existing-worktree-none">
            {total === 0 ? 'This repository has no other worktrees.' : 'Every worktree is already in the sidebar.'}
          </li>
        )}
        {worktrees !== null && worktrees.length > 0 && shown.length === 0 && (
          <li className="branch-switcher-section-label">No worktree matches.</li>
        )}
        {shown.map((w) => (
          <li key={w.path} className="branch-switcher-item">
            <button
              className="branch-switcher-row"
              data-testid="existing-worktree-row"
              title={tooltip(w.path)}
              disabled={busy}
              onClick={() => { onPick(w.path) }}
            >
              <span className="branch-switcher-row-name">{lastPathSegment(w.path) || w.path}</span>
              <span className="branch-switcher-row-meta">{w.branch ?? 'detached'}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="modal-actions">
        <button type="button" className="btn" data-testid="existing-worktree-back" onClick={onBack}>Back</button>
      </div>
    </>
  )
}
