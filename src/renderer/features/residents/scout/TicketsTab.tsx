import { type JSX, useCallback, useEffect, useRef, useState } from 'react'
import type { TicketAction, TicketList, TicketRow as Row, TicketSection } from '@shared/domain/residentTickets'
import { loadResidentTickets, residentTicketAction } from '../../../state/residentTickets'
import { readTicketBacklogShown, readTicketSectionCollapsed, writeTicketBacklogShown, writeTicketSectionCollapsed } from '../../../state/uiState'
import { ChevronIcon } from '../../../ui/icons/ChevronIcon'
import { describeError } from '../../../ui/errors'
import { RefreshIcon } from '../../../ui/icons'
import { TicketRow } from './TicketRow'

type Load = { kind: 'loading' } | { kind: 'ready'; list: TicketList | null } | { kind: 'failed'; message: string }

/** Whether `row` matches the search: its number (with or without `#`), title or note, case ignored. */
function rowMatches(row: Row, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === '') return true
  const bare = q.startsWith('#') ? q.slice(1) : q
  if (bare !== '' && String(row.iid).includes(bare)) return true
  return row.title.toLowerCase().includes(q) || (row.note ?? '').toLowerCase().includes(q)
}

interface SectionProps { residentId: string; section: TicketSection; query: string; backlogShown: boolean; onAction: (a: TicketAction) => void }

function Section({ residentId, section, query, backlogShown, onAction }: SectionProps): JSX.Element | null {
  const foldKey = `${residentId}:${section.id}`
  const [collapsed, setCollapsed] = useState(() => readTicketSectionCollapsed(foldKey))
  const searching = query.trim() !== ''
  const rows = section.rows.filter((r) => rowMatches(r, query))
  const backlogged = searching || backlogShown ? section.backlogged.filter((r) => rowMatches(r, query)) : []
  if (searching && rows.length === 0 && backlogged.length === 0) return null
  const open = searching || !collapsed
  const fold = (): void => { setCollapsed(!collapsed); writeTicketSectionCollapsed(foldKey, !collapsed) }
  return (
    <section className="ticket-section" data-testid={`ticket-section-${section.id}`}>
      <h3 className="ticket-section-title">
        <button type="button" className="ticket-section-toggle" data-testid={`ticket-section-toggle-${section.id}`} aria-expanded={open} onClick={fold}>
          <ChevronIcon expanded={open} />
          {section.title}
        </button>
        <span className="ticket-section-count" data-testid={`ticket-section-count-${section.id}`}>{section.rows.length}</span>
      </h3>
      {!open ? null : rows.length === 0 && backlogged.length === 0
        ? <p className="proactive-empty">Nothing here now.</p>
        : (
          <ul className="ticket-rows">
            {rows.map((r) => <TicketRow key={r.iid} row={r} onAction={onAction} />)}
            {backlogged.map((r) => <TicketRow key={r.iid} row={r} onAction={onAction} />)}
          </ul>
        )}
    </section>
  )
}

/**
 * Keeps only the newest answer: each read or write takes a number, and an answer that is not the
 * latest one asked for, or arrives after the tab closed, is dropped.
 */
function useLatest(): { take: () => number; isLatest: (n: number) => boolean } {
  const asked = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  return useRef({ take: () => ++asked.current, isLatest: (n: number) => mounted.current && n === asked.current }).current
}

function Body({ load, name, query, residentId, backlogShown, onAction }: { load: Load; name: string; query: string; residentId: string; backlogShown: boolean; onAction: (a: TicketAction) => void }): JSX.Element {
  if (load.kind === 'loading') return <p className="proactive-empty">{`Reading ${name}'s tickets…`}</p>
  if (load.kind === 'failed') return <p className="proactive-refusal" role="alert">{load.message}</p>
  if (load.list === null) return <p className="proactive-empty" data-testid="tickets-empty">{`${name} has no ticket list yet. It makes one on its next cycle.`}</p>
  const sections = load.list.sections
  const anyMatch = sections.some((s) => [...s.rows, ...s.backlogged].some((r) => rowMatches(r, query)))
  return (
    <>
      {query.trim() !== '' && !anyMatch && <p className="proactive-empty">No ticket matches.</p>}
      {sections.map((s) => <Section key={s.id} residentId={residentId} section={s} query={query} backlogShown={backlogShown} onAction={onAction} />)}
    </>
  )
}

/** Shows or hides the backlogged tickets of every section at once; nothing when there are none. */
function BacklogToggle({ count, shown, onToggle }: { count: number; shown: boolean; onToggle: () => void }): JSX.Element | null {
  if (count === 0) return null
  return (
    <button type="button" className="tickets-backlog" aria-pressed={shown} aria-label="Show the backlog" title={shown ? 'Hide backlogged tickets' : 'Show backlogged tickets'} data-testid="tickets-backlog-toggle" onClick={onToggle}>
      Backlog
      <span className="ticket-section-count">{count}</span>
    </button>
  )
}

/** A resident's (Scout's) ranked tickets by section, with the person's own notes and backlog, and a search across them all. */
export function TicketsTab({ residentId, name }: { residentId: string; name: string }): JSX.Element {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [reading, setReading] = useState(true)
  const [query, setQuery] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [backlogShown, setBacklogShown] = useState(() => readTicketBacklogShown(residentId))
  const latest = useLatest()
  const read = useCallback((): void => {
    const n = latest.take()
    setReading(true)
    loadResidentTickets(residentId).then(
      (list) => { if (latest.isLatest(n)) { setLoad({ kind: 'ready', list }); setReading(false) } },
      (e: unknown) => { if (latest.isLatest(n)) { setLoad({ kind: 'failed', message: describeError(e).message }); setReading(false) } },
    )
  }, [latest, residentId])
  useEffect(() => { read() }, [read])
  const act = (action: TicketAction): void => {
    const n = latest.take()
    setRefusal(null)
    residentTicketAction(residentId, action).then(
      (list) => { if (latest.isLatest(n)) { setLoad({ kind: 'ready', list }); setReading(false) } },
      (e: unknown) => { if (latest.isLatest(n)) { setRefusal(describeError(e).message); setReading(false) } },
    )
  }
  const backlogged = load.kind === 'ready' ? (load.list?.sections ?? []).reduce((n, s) => n + s.backlogged.length, 0) : 0
  return (
    <div className="tickets-tab" data-testid="tickets-tab">
      <div className="tickets-top">
        <input
          className="proactive-input tickets-search"
          type="text"
          aria-label="Search tickets"
          placeholder="Search tickets"
          title="By number, title or note"
          value={query}
          data-testid="tickets-search"
          onChange={(e) => { setQuery(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Escape' && query !== '') { e.stopPropagation(); setQuery('') } }}
        />
        <BacklogToggle count={backlogged} shown={backlogShown} onToggle={() => { setBacklogShown(!backlogShown); writeTicketBacklogShown(residentId, !backlogShown) }} />
        <button type="button" className="resident-icon-btn" aria-label="Refresh tickets" title="Refresh tickets" disabled={reading} data-testid="tickets-refresh" onClick={read}>
          <RefreshIcon />
        </button>
      </div>
      {refusal !== null && <p className="proactive-refusal" role="alert">{refusal}</p>}
      <Body load={load} name={name} query={query} residentId={residentId} backlogShown={backlogShown} onAction={act} />
    </div>
  )
}
