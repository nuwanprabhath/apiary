import { type JSX, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { WorktreeConflict } from '@shared/types'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { Listbox, useListboxNav } from '../../ui/Listbox'
import { Modal } from '../../ui/Modal'
import { NameText } from '../../ui/NameText'
import { tooltip } from '@shared/text'

interface Props {
  conflict: WorktreeConflict
  busy: boolean
  onPull: () => void
  onOpenSession: () => void
  /** Switches the worktree holding the branch to `otherTo`, then checks the branch out here. */
  onMoveOther: (otherTo: string) => void
  onCancel: () => void
}

/**
 * The path is shown but never sent back: every action names the *branch*, and main re-derives the
 * worktree from the repository each time (see `requireWorktreeFor`).
 */
export function WorktreeConflictDialog(
  { conflict, busy, onPull, onOpenSession, onMoveOther, onCancel }: Props,
): JSX.Element {
  const hasChoices = conflict.choices.length > 0
  return (
    <ErrorBoundary label="This dialog">
      <Modal
        testId="worktree-conflict-dialog"
        titleId="worktree-conflict-title"
        onClose={onCancel}
        // With a list to search, typing is what comes next; without one, the buttons are all.
        {...(hasChoices ? { initialFocusSelector: '[data-testid="worktree-conflict-search"]' } : {})}
      >
        <h2 id="worktree-conflict-title"><NameText text={conflict.branch} /> is checked out in another worktree</h2>
        <p>
          Git will not check it out twice. It is in{' '}
          <strong data-testid="worktree-conflict-label"><NameText text={conflict.label} /></strong>.
        </p>
        <p className="muted" data-testid="worktree-conflict-path"><NameText text={conflict.worktreePath} /></p>
        {hasChoices && <OtherBranchPicker conflict={conflict} busy={busy} onMoveOther={onMoveOther} />}
        <div className="modal-actions">
          <button className="btn" data-testid="worktree-conflict-cancel" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button className="btn" data-testid="worktree-conflict-session" disabled={busy} onClick={onOpenSession}>
            New session there
          </button>
          <button
            className="btn primary"
            data-testid="worktree-conflict-pull"
            disabled={busy}
            onClick={onPull}
          >
            {busy ? 'Working…' : 'Pull it there'}
          </button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}

/**
 * Which branch the other worktree moves to: a search box over a short list, since there can be
 * dozens of branches. The highlighted row is the choice; typing keeps it on a row still shown,
 * arrows move it, Enter or "Switch both" acts on it, a double-click acts at once. This folder's
 * own branch comes first, as a swap.
 */
function OtherBranchPicker(
  { conflict, busy, onMoveOther }: { conflict: WorktreeConflict; busy: boolean; onMoveOther: (otherTo: string) => void },
): JSX.Element {
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(conflict.choices[0] ?? '')
  const listRef = useRef<HTMLElement | null>(null)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q === '' ? conflict.choices : conflict.choices.filter((b) => b.toLowerCase().includes(q))
  }, [conflict.choices, query])
  // The choice is always a row on screen, so Enter never acts on one the filter has hidden.
  const chosen = shown.includes(picked) ? picked : (shown[0] ?? null)

  // Held at the opening height: the dialog is centred, so a shrinking list moves the search box.
  useLayoutEffect(() => {
    const list = listRef.current
    if (list !== null) list.style.minHeight = `${String(list.offsetHeight)}px`
  }, [])

  useEffect(() => {
    if (chosen === null) return
    listRef.current?.querySelector(`[data-branch="${CSS.escape(chosen)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [chosen])

  const act = (): void => { if (chosen !== null && !busy) onMoveOther(chosen) }
  const { onKeyDown } = useListboxNav({
    count: shown.length,
    active: chosen === null ? -1 : shown.indexOf(chosen),
    setActive: (index) => { const s = shown[index]; if (s !== undefined) setPicked(s) },
    onChoose: act,
  })

  return (
    <div className="worktree-conflict-move">
      <label htmlFor="worktree-conflict-search">To have it here, switch <NameText text={conflict.label} /> to</label>
      <input
        id="worktree-conflict-search"
        className="search"
        data-testid="worktree-conflict-search"
        placeholder={`Search ${String(conflict.choices.length)} branches`}
        value={query}
        disabled={busy}
        onChange={(e) => { setQuery(e.target.value) }}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded="true"
        aria-controls="worktree-conflict-choices"
        aria-activedescendant={chosen === null ? undefined : `worktree-conflict-choice-${String(shown.indexOf(chosen))}`}
      />
      <Listbox
        as="ul"
        id="worktree-conflict-choices"
        ref={listRef}
        className="branch-switcher-list worktree-conflict-choices"
        label={`Branches for ${conflict.label}`}
      >
        {shown.length === 0 && <li className="empty" data-testid="worktree-conflict-none">No branch matches</li>}
        {shown.map((b, i) => (
          <li key={b} role="presentation">
            <button
              id={`worktree-conflict-choice-${String(i)}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={b === chosen}
              className="branch-switcher-row worktree-conflict-choice"
              data-testid="worktree-conflict-choice"
              data-branch={b}
              data-active={b === chosen}
              disabled={busy}
              onClick={() => { setPicked(b) }}
              onDoubleClick={() => { if (!busy) onMoveOther(b) }}
            >
              <span className="branch-switcher-row-name" title={tooltip(b)}>{b}</span>
              {b === conflict.current && <span className="worktree-conflict-swap">swap with this one</span>}
            </button>
          </li>
        ))}
      </Listbox>
      <div className="worktree-conflict-move-row">
        {/* A line per worktree, wrapping before it is clipped: the end of a long branch name is
            usually the part that tells two apart. */}
        <div className="muted worktree-conflict-summary" data-testid="worktree-conflict-summary">
          {chosen === null
            ? <span>Pick a branch for it</span>
            : (
                <>
                  <span><NameText text={conflict.label} /> → <strong><NameText text={chosen} /></strong></span>
                  <span>here → <strong><NameText text={conflict.branch} /></strong></span>
                </>
              )}
        </div>
        <button
          className="btn"
          data-testid="worktree-conflict-move"
          disabled={busy || chosen === null}
          onClick={act}
        >
          Switch both
        </button>
      </div>
    </div>
  )
}
