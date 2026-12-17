import { type JSX, useRef, useState } from 'react'
import type { TicketAction, TicketRow as Row } from '@shared/domain/residentTickets'
import { TICKET_NOTE_MAX } from '@shared/domain/residentTickets'
import { openReferenceLink } from '../../../state/mentions'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'
import { PencilIcon } from '../../../ui/icons'
import { ArchiveIcon } from '../../../ui/icons/ArchiveIcon'

interface Props {
  row: Row
  onAction: (action: TicketAction) => void
}

/** The note editor: Enter or leaving the field saves, Escape cancels; whichever comes first wins. */
function NoteField({ note, onSave, onCancel }: { note: string; onSave: (text: string) => void; onCancel: () => void }): JSX.Element {
  const [text, setText] = useState(note)
  const done = useRef(false)
  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    if (save) onSave(text.trim())
    else onCancel()
  }
  return (
    <input
      ref={focusAskedFor}
      className="proactive-input ticket-note-input"
      aria-label="Your note"
      placeholder="Your note (empty removes it)"
      maxLength={TICKET_NOTE_MAX}
      value={text}
      data-testid="ticket-note-input"
      onChange={(e) => { setText(e.target.value) }}
      onBlur={() => { finish(true) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true) }
        else if (e.key === 'Escape') { e.stopPropagation(); finish(false) }
      }}
    />
  )
}

const WHY_CLAMP_AT = 160

/** The reasons as one muted line; a long one (a code check's evidence) clamps to two lines with a toggle. */
function Why({ text }: { text: string }): JSX.Element {
  const [open, setOpen] = useState(false)
  const long = text.length > WHY_CLAMP_AT
  return (
    <>
      <span className="ticket-why" data-clamped={long && !open ? 'true' : undefined}>{text}</span>
      {long && (
        <button type="button" className="ticket-more" aria-expanded={open} onClick={() => { setOpen(!open) }}>
          {open ? 'less' : 'more'}
        </button>
      )}
    </>
  )
}

function IidLink({ row }: { row: Row }): JSX.Element {
  const label = `#${String(row.iid)}`
  const { url } = row
  if (url === null) return <span className="ticket-iid">{label}</span>
  return (
    <button type="button" className="ticket-iid ticket-link" title={url} data-testid={`ticket-link-${String(row.iid)}`} onClick={() => { openReferenceLink(url) }}>
      {label}
    </button>
  )
}

/**
 * One ticket. Line 1: `#iid` (a link when tka knows the page) and the title across the whole width;
 * no list number, since tka resolves one from its last markdown listing, not this list. Line 2: its tags (pool, type, size, and "Backlog" on every backlogged ticket) and why,
 * with the note and backlog buttons on the right. Then the person's note, or its editor.
 */
export function TicketRow({ row, onAction }: Props): JSX.Element {
  const [editing, setEditing] = useState(false)
  const iid = String(row.iid)
  const save = (text: string): void => {
    setEditing(false)
    if (text === (row.note ?? '')) return
    onAction(text === '' ? { iid: row.iid, kind: 'clearNote' } : { iid: row.iid, kind: 'note', text })
  }
  const tags = [row.pool, row.type, row.size].filter((t): t is string => t !== null && t !== '')
  const backlogLabel = row.backlog ? 'Back to the list' : 'Move to backlog'
  return (
    <li className="ticket-row" data-backlog={row.backlog} data-testid={`ticket-${iid}`}>
      <div className="ticket-row-head">
        <IidLink row={row} />
        {row.title}
      </div>
      <div className="ticket-row-meta">
        <span className="ticket-meta-text">
          {tags.map((t, i) => <span key={`${String(i)}-${t}`} className="ticket-tag">{t}</span>)}
          {row.backlog && <span className="ticket-tag" data-kind="backlog">Backlog</span>}
          {row.why.length > 0 && <Why text={row.why.join('; ')} />}
        </span>
        <span className="ticket-actions">
          <button type="button" className="icon-button" aria-label={`Edit the note on #${iid}`} title="Edit your note" data-testid={`ticket-note-edit-${iid}`} onClick={() => { setEditing(true) }}>
            <PencilIcon />
          </button>
          <button type="button" className="icon-button" aria-label={backlogLabel} title={backlogLabel} data-testid={`ticket-backlog-${iid}`} onClick={() => { onAction({ iid: row.iid, kind: row.backlog ? 'unbacklog' : 'backlog' }) }}>
            <ArchiveIcon out={row.backlog} />
          </button>
        </span>
      </div>
      {editing
        ? <NoteField note={row.note ?? ''} onSave={save} onCancel={() => { setEditing(false) }} />
        : row.note !== null && <p className="ticket-note" data-testid={`ticket-note-${iid}`}>{row.note}</p>}
    </li>
  )
}
