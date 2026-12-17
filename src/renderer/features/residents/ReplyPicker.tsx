import type { ReplyChoice } from '@shared/replyButtons'
import { type JSX, useState } from 'react'

const FLAT_MAX = 8
const OPEN_GROUPS = 3
const FILTER_MIN = 21

const linesOf = (draft: string): string[] => draft.split('\n')

/** The draft with `send` added on its own line, right after the last picked choice that comes before it, else at the end. */
function withLine(draft: string, send: string, choices: readonly ReplyChoice[]): string {
  const lines = linesOf(draft).filter((l, i, all) => l !== '' || i < all.length - 1)
  const at = choices.findIndex((c) => c.send === send)
  const rank = (l: string): number => choices.findIndex((c) => c.send === l)
  // Before the first picked choice that comes later in the list, else at the end.
  const before = lines.findIndex((l) => rank(l) > at)
  if (before >= 0) { lines.splice(before, 0, send); return lines.join('\n') }
  return [...lines.filter((l) => l !== ''), send].join('\n')
}

function withoutLine(draft: string, send: string): string {
  const lines = linesOf(draft)
  const i = lines.indexOf(send)
  if (i >= 0) lines.splice(i, 1)
  return lines.join('\n')
}

function Chip({ choice, on, disabled, toggle }: { choice: ReplyChoice; on: boolean; disabled: boolean; toggle: (send: string) => void }): JSX.Element {
  return (
    <button
      type="button" className="reply-chip" data-testid="resident-reply-chip" aria-pressed={on} disabled={disabled}
      onClick={() => { toggle(choice.send) }}
    >{choice.send}</button>
  )
}

/**
 * The replies a message invites, as toggle chips. Pressing one puts its line in the message box,
 * pressing it again takes the line out; nothing is sent until the person sends. A chip is pressed
 * while its exact line is in the draft, so editing the line makes it the person's own.
 */
export function ReplyPicker({ choices, draft, onDraft, disabled }: {
  choices: readonly ReplyChoice[]
  draft: string
  onDraft: (text: string) => void
  disabled: boolean
}): JSX.Element {
  const [filter, setFilter] = useState('')
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const lines = new Set(linesOf(draft))
  const picked = choices.filter((c) => lines.has(c.send))
  const toggle = (send: string): void => { onDraft(lines.has(send) ? withoutLine(draft, send) : withLine(draft, send, choices)) }
  const setMany = (sends: readonly string[], on: boolean): void => {
    let next = draft
    for (const s of sends) {
      if (on && !linesOf(next).includes(s)) next = withLine(next, s, choices)
      if (!on) next = withoutLine(next, s)
    }
    onDraft(next)
  }
  const needle = filter.trim().toLowerCase()
  const shown = choices.filter((c) => needle === '' || c.send.toLowerCase().includes(needle))
  const chip = (c: ReplyChoice): JSX.Element => <Chip key={c.send} choice={c} on={lines.has(c.send)} disabled={disabled} toggle={toggle} />
  const groups = [...new Set(shown.map((c) => c.group))]
  return (
    <div className="reply-picker" data-testid="reply-picker">
      <div className="reply-picker-scroll">
        {choices.length >= FILTER_MIN && (
          <input
            className="reply-picker-filter" type="search" placeholder="Filter replies…" aria-label="Filter replies" value={filter}
            onChange={(e) => { setFilter(e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Escape' && filter !== '') { e.stopPropagation(); setFilter('') } }}
          />
        )}
        {choices.length <= FLAT_MAX
          ? <div className="reply-chips">{shown.map(chip)}</div>
          : groups.map((g, i) => {
            const mine = shown.filter((c) => c.group === g)
            const open = needle !== '' || i < OPEN_GROUPS || opened.has(g)
            const count = choices.filter((c) => c.group === g).length
            return (
              <section key={g} className="reply-group" data-testid="reply-group">
                <header className="reply-group-head">
                  <button
                    type="button" className="reply-group-title" aria-expanded={open}
                    onClick={() => { setOpened((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n }) }}
                  >{g} · {count} {count === 1 ? 'reply' : 'replies'}</button>
                  <button type="button" className="reply-link" disabled={disabled} onClick={() => { setMany(mine.map((c) => c.send), true) }}>Select all</button>
                  <button type="button" className="reply-link" disabled={disabled} onClick={() => { setMany(mine.map((c) => c.send), false) }}>Clear</button>
                </header>
                {open && <div className="reply-chips">{mine.map(chip)}</div>}
              </section>
            )
          })}
        {shown.length === 0 && <p className="reply-none">No replies match.</p>}
      </div>
      {picked.length > 0 && (
        <div className="reply-summary" role="status">
          <span>{picked.length} selected</span>
          <button type="button" className="reply-link" onClick={() => { setMany(picked.map((c) => c.send), false) }}>Clear</button>
        </div>
      )}
    </div>
  )
}
