import { type JSX, useEffect, useRef, useState } from 'react'
import { errorMessage } from '@shared/errors'
import { checkPlaybook, PLAYBOOK_LIMITS } from '@shared/playbooks/fillIns'
import { PLAYBOOK_MODE_LABELS, type PlaybookDraft, type PlaybookListItem } from '@shared/playbooks/types'
import {
  deletePlaybook, playbookDefaultsStore, playbooksStore, savePlaybook, usePlaybookDefaults, usePlaybooks,
} from '../../../state/playbooksStore'
import { treeStore } from '../../../state/treeStore'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { Modal } from '../../../ui/Modal'
import { SettingGroup } from '../../../ui/SettingRows'
import { Switch } from '../../../ui/Switch'
import { GripIcon } from '../../../ui/icons'
import { usePlaybookReorder, type ReorderProps } from './usePlaybookReorder'
import { useOpenEdit } from '../openEdits'
import { draftToSave, EMPTY_DRAFT, openEditor, PlaybookEditor, type EditorState } from './PlaybookEditor'
import { DefaultProjects } from './PlaybookDefaultProjects'
import { NameText } from '../../../ui/NameText'

const MINUTE = 60_000

const sessionsOrUnits = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago". */
function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE)
  if (!Number.isFinite(minutes) || minutes < 1) return 'just now'
  if (minutes < 60) return `${sessionsOrUnits(minutes, 'minute')} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${sessionsOrUnits(hours, 'hour')} ago`
  return `${sessionsOrUnits(Math.floor(hours / 24), 'day')} ago`
}

const toDraft = (p: PlaybookListItem): PlaybookDraft => ({
  id: p.id, name: p.name, when: p.when, text: p.text, mode: p.mode, projects: [...p.projects], enabled: p.enabled,
})

/** "<name> copy", then "<name> copy 2"…, cut so it stays within the name limit. */
function copyName(name: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((t) => t.trim().toLowerCase()))
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' copy' : ` copy ${String(n)}`
    const candidate = name.slice(0, PLAYBOOK_LIMITS.name - suffix.length) + suffix
    if (!lower.has(candidate.toLowerCase())) return candidate
  }
}

function DeleteDialog({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: () => void }): JSX.Element {
  return (
    <ErrorBoundary label="This dialog">
      <Modal
        testId="playbook-delete-dialog"
        titleId="playbook-delete-title"
        onClose={onCancel}
        initialFocusSelector='[data-testid="playbook-delete-cancel"]'
      >
        <h2 id="playbook-delete-title">Delete the playbook &apos;<NameText text={name} />&apos;?</h2>
        <p>Sessions stop seeing it. Rows that show it was followed stay in their sessions.</p>
        <div className="modal-actions">
          <button className="btn" data-testid="playbook-delete-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn danger" data-testid="playbook-delete-confirm" onClick={onConfirm}>Delete</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}

function FollowsList({ playbook }: { playbook: PlaybookListItem }): JSX.Element {
  treeStore.useTree()
  return (
    <div className="playbook-follows-list" data-testid={`playbook-follows-list-${playbook.id}`}>
      {playbook.follows.sessionIds.map((id) => (
        <span key={id} className="playbook-follows-item">
          {treeStore.findSessionById(id)?.title ?? 'A session no longer in Apiary'}
        </span>
      ))}
    </div>
  )
}

function FollowsLine({ playbook, open, onToggle }: { playbook: PlaybookListItem; open: boolean; onToggle: () => void }): JSX.Element {
  const { count, last } = playbook.follows
  if (count === 0) return <span className="settings-help" data-testid={`playbook-follows-${playbook.id}`}>Not followed yet</span>
  const sessions = playbook.follows.sessionIds.length
  return (
    <span className="settings-help" data-testid={`playbook-follows-${playbook.id}`}>
      Followed in{' '}
      <button
        type="button" className="playbook-follows-count" data-testid={`playbook-follows-open-${playbook.id}`}
        aria-expanded={open} onClick={onToggle}
      >
        {sessionsOrUnits(sessions, 'session')}
      </button>
      {last !== null && `, last ${timeAgo(last)}`}
    </span>
  )
}

function PlaybookCard(
  { playbook, all, reorder, onEdit, onDelete }: {
    playbook: PlaybookListItem; all: readonly PlaybookListItem[]; reorder: ReorderProps | null; onEdit: () => void; onDelete: () => void
  },
): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [followsOpen, setFollowsOpen] = useState(false)
  const defaults = usePlaybookDefaults()
  const run = (draft: PlaybookDraft): void => {
    setError(null)
    savePlaybook(draft).catch((e: unknown) => { setError(errorMessage(e)) })
  }
  const id = playbook.id
  return (
    <section className="settings-card playbook-card" data-testid={`playbook-card-${id}`} data-enabled={playbook.enabled} {...reorder?.card}>
      <div className="playbook-card-head">
        {reorder !== null && (
          <button
            type="button" className="icon-button quiet playbook-drag-handle" data-testid={`playbook-move-${id}`}
            aria-label={`Move ${playbook.name}: drag it, or press Alt and the up or down arrow`}
            title="Drag to reorder, or Alt+↑ / Alt+↓"
            {...reorder.handle}
          >
            <GripIcon />
          </button>
        )}
        <span className="playbook-card-title">
          <strong className="playbook-card-name">{playbook.name}</strong>
          <span className="playbook-card-when">{playbook.when}</span>
          <span className="settings-help">
            {[PLAYBOOK_MODE_LABELS[playbook.mode], ...playbook.projects].join(' · ')}
            {playbook.projects.length === 0 && ' · '}
            {playbook.projects.length === 0 && (defaults.length > 0
              ? <span data-testid={`playbook-uses-defaults-${id}`}>The default projects</span>
              : <span className="account-sign-in-warning" data-testid={`playbook-no-project-${id}`}>Applies to no project yet</span>)}
          </span>
        </span>
        <Switch
          checked={playbook.enabled} label={`Use ${playbook.name}`} testId={`playbook-enabled-${id}`}
          onChange={(enabled) => { run({ ...toDraft(playbook), enabled }) }}
        />
      </div>
      <div className="playbook-card-foot">
        <FollowsLine playbook={playbook} open={followsOpen} onToggle={() => { setFollowsOpen((o) => !o) }} />
        <span className="playbook-card-actions">
          <button className="btn quiet small" data-testid={`playbook-edit-${id}`} onClick={onEdit}>Edit</button>
          <button
            className="btn quiet small" data-testid={`playbook-duplicate-${id}`}
            onClick={() => { run({ ...toDraft(playbook), id: null, name: copyName(playbook.name, all.map((p) => p.name)) }) }}
          >
            Duplicate
          </button>
          <button className="btn quiet small settings-destructive" data-testid={`playbook-delete-${id}`} onClick={onDelete}>Delete…</button>
        </span>
      </div>
      {followsOpen && playbook.follows.count > 0 && <FollowsList playbook={playbook} />}
      {error !== null && <span className="settings-help remote-pairing-error" role="alert">{error}</span>}
    </section>
  )
}

/** What the dialog's Save does with an open editor: the editor's own Save, refused with the first thing wrong. */
async function commitEditor(state: EditorState): Promise<void> {
  const draft = draftToSave(state)
  const errors = checkPlaybook(draft, playbooksStore.getSnapshot() ?? [], playbookDefaultsStore.getSnapshot())
  if (errors[0] !== undefined) throw new Error(errors[0])
  await savePlaybook(draft)
}

const opened = openEditor

/**
 * Settings → Playbooks: ways the person wants certain work done, which Apiary's sessions in a
 * playbook's projects follow. Each change goes to main through the playbook commands at once (the
 * switch, Duplicate, Delete) or on the editor's own Save; none is part of the dialog's draft. An
 * open editor is an open edit (`openEdits.ts`): the dialog's Save saves it, its Cancel asks first.
 */
export function PlaybooksSection({ openPlaybook = null }: { openPlaybook?: string | null }): JSX.Element {
  const playbooks = usePlaybooks()
  const editor = useOpenEdit<EditorState>('playbook-editor', 'playbooks', commitEditor)
  const reorderOf = usePlaybookReorder((playbooks ?? []).map((p) => p.id))
  const editing = editor.value
  // Opened from the chip's pencil: that playbook's editor, once, unless an editor is already open.
  const asked = useRef(openPlaybook)
  useEffect(() => {
    if (asked.current === null || playbooks === null) return
    const p = playbooks.find((x) => x.id === asked.current)
    asked.current = null
    if (p !== undefined && editing === null) editor.hold(opened(toDraft(p)), false)
  }, [playbooks, editing, editor])
  const [deleting, setDeleting] = useState<PlaybookListItem | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (playbooks === null) return <p className="settings-help" data-testid="playbooks-section">Loading playbooks…</p>
  const projectsUsed = playbooks.flatMap((p) => p.projects)
  if (editing !== null) {
    return (
      <div className="settings-groups" data-testid="playbooks-section">
        <DefaultProjects suggestions={projectsUsed} />
        <PlaybookEditor
          state={editing} error={editor.error} playbooks={playbooks}
          onChange={(next) => { editor.hold(next, next.touched) }} onDone={editor.drop}
        />
      </div>
    )
  }
  const remove = (p: PlaybookListItem): void => {
    setDeleting(null)
    setError(null)
    deletePlaybook(p.id).catch((e: unknown) => { setError(errorMessage(e)) })
  }
  const newButton = (
    <button className="btn small" data-testid="playbook-new" onClick={() => { editor.hold(opened(EMPTY_DRAFT), false) }}>New playbook…</button>
  )
  return (
    <div className="settings-groups" data-testid="playbooks-section">
      <DefaultProjects suggestions={projectsUsed} />
      {playbooks.length === 0 ? (
        <SettingGroup title="Your playbooks">
          <div className="settings-row playbooks-empty" data-testid="playbooks-empty">
            <p className="settings-help">No playbooks yet. Make one from the instructions you keep pasting into sessions.</p>
            {newButton}
          </div>
        </SettingGroup>
      ) : (
        <SettingGroup title="Your playbooks" action={newButton} plain>
          {playbooks.map((p) => (
            <PlaybookCard
              key={p.id} playbook={p} all={playbooks} reorder={playbooks.length > 1 ? reorderOf(p.id) : null}
              onEdit={() => { editor.hold(opened(toDraft(p)), false) }} onDelete={() => { setDeleting(p) }}
            />
          ))}
        </SettingGroup>
      )}
      {error !== null && <span className="settings-help remote-pairing-error" role="alert">{error}</span>}
      {deleting !== null && <DeleteDialog name={deleting.name} onCancel={() => { setDeleting(null) }} onConfirm={() => { remove(deleting) }} />}
    </div>
  )
}
