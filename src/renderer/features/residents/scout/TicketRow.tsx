import { type JSX, useRef, useState } from 'react'
import type { TicketAction, TicketRow as Row } from '@shared/domain/residentTickets'
import { TICKET_NOTE_MAX } from '@shared/domain/residentTickets'
import { openReferenceLink } from '../../../state/mentions'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'
import { NoteIcon, PencilIcon } from '../../../ui/icons'
import { ArchiveIcon } from '../../../ui/icons/ArchiveIcon'
import { ticketFacts } from './ticketText'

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

/** Why the ticket is ranked here, one reason a line, in an opened ticket. */
function Reasons({ why }: { why: readonly string[] }): JSX.Element {
  return (
    <section className="ticket-detail">
      <h4 className="ticket-detail-title">Why it is here</h4>
      <ul className="ticket-reasons">{why.map((w, i) => <li key={`${String(i)}-${w}`}>{w}</li>)}</ul>
    </section>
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

function RowActions({ row, onAction, onEdit }: Props & { onEdit: () => void }): JSX.Element {
  const iid = String(row.iid)
  const backlogLabel = row.backlog ? 'Back to the list' : 'Move to backlog'
  return (
    <span className="ticket-actions">
      <button type="button" className="resident-icon-btn ticket-action-more" aria-label={`Edit the note on #${iid}`} title="Edit your note" data-testid={`ticket-note-edit-${iid}`} onClick={onEdit}>
        <PencilIcon />
      </button>
      <button type="button" className="resident-icon-btn" aria-label={backlogLabel} title={backlogLabel} data-testid={`ticket-backlog-${iid}`} onClick={() => { onAction({ iid: row.iid, kind: row.backlog ? 'unbacklog' : 'backlog' }) }}>
        <ArchiveIcon out={row.backlog} />
      </button>
    </span>
  )
}

/**
 * One ticket, its number in a column of its own (`#iid`, a link when tka knows the page; never the
 * list number, since tka resolves one from its last markdown listing, not this list). Beside it: the
 * title on one line, then its facts and reasons as one line of text with the row's actions at the
 * end, then the person's note or its editor. The title opens the ticket: all of the title, each
 * reason on its own line, the whole note.
 */
export function TicketRow({ row, onAction }: Props): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  const iid = String(row.iid)
  const save = (text: string): void => {
    setEditing(false)
    if (text === (row.note ?? '')) return
    onAction(text === '' ? { iid: row.iid, kind: 'clearNote' } : { iid: row.iid, kind: 'note', text })
  }
  const meta = [...ticketFacts(row), ...(open ? [] : row.why)].join(' · ')
  return (
    <li className="ticket-row" data-backlog={row.backlog} data-open={open} data-testid={`ticket-${iid}`}>
      <div className="ticket-row-head">
        <IidLink row={row} />
        <button type="button" className="ticket-title" title={open ? undefined : row.title} aria-expanded={open} data-testid={`ticket-title-${iid}`} onClick={() => { setOpen(!open) }}>{row.title}</button>
      </div>
      <div className="ticket-row-meta">
        <span className="ticket-meta" title={open ? undefined : meta}>{meta}</span>
        <RowActions row={row} onAction={onAction} onEdit={() => { setEditing(true) }} />
      </div>
      {open && row.why.length > 0 && <Reasons why={row.why} />}
      {editing
        ? <NoteField note={row.note ?? ''} onSave={save} onCancel={() => { setEditing(false) }} />
        : row.note !== null && (
          <section className="ticket-detail">
            {open && <h4 className="ticket-detail-title">Your note</h4>}
            <div className="ticket-note">
              {!open && <NoteIcon />}
              <p className="ticket-note-text" title={open ? undefined : row.note} data-testid={`ticket-note-${iid}`}>{row.note}</p>
            </div>
          </section>
        )}
    </li>
  )
}
