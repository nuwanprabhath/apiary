import { type JSX, memo, useState } from 'react'
import type { FollowingCall } from '@shared/chatTimeline'
import type { FollowingHeader } from '@shared/playbooks/followingHeader'
import type { PlaybookListItem } from '@shared/playbooks/types'
import { fillText } from '@shared/playbooks/fillIns'
import { formatMessageDateTime, formatMessageTime } from '@shared/time'
import { usePlaybooks } from '../../state/playbooksStore'
import { requestSend } from '../../state/sendRequests'
import { tooltip } from '@shared/text'

/** The fill-ins shown inline, and how long each value may be before it ends in an ellipsis. */
const SHOWN_VALUES = 3
const VALUE_CHARS = 24

const shortValue = (v: string): string => (v.length > VALUE_CHARS ? `${v.slice(0, VALUE_CHARS - 1)}…` : v)

const NOT_STARTED: Partial<Record<FollowingHeader['outcome'], string>> = {
  declined: 'declined',
  paused: 'paused',
  missing: 'no longer exists',
}

/** The playbook as it is now, against the version the session started following. */
function sinceThen(header: FollowingHeader, list: PlaybookListItem[] | null): { kind: 'same' | 'unknown' | 'removed' } | { kind: 'edited'; now: PlaybookListItem } {
  if (list === null) return { kind: 'unknown' }
  const now = list.find((p) => p.id === header.id)
  if (now === undefined) return { kind: 'removed' }
  return Date.parse(now.updatedAt) > Date.parse(header.updated) ? { kind: 'edited', now } : { kind: 'same' }
}

/** What the "Send the new version" button sends: the playbook as it is now, filled with the values it was started with. */
function newVersionMessage(p: Pick<PlaybookListItem, 'name' | 'text'>, values: Record<string, string>): string {
  return `The playbook "${p.name}" changed; follow this version instead:\n\n${fillText(p.text, values)}`
}

function Values({ values }: { values: Record<string, string> }): JSX.Element | null {
  const shown = Object.entries(values).slice(0, SHOWN_VALUES)
  if (shown.length === 0) return null
  return (
    <>
      {shown.map(([k, v]) => (
        <span key={k} className="chat-following-value" title={v.length > VALUE_CHARS ? tooltip(`${k}: ${v}`) : undefined}>
          <span className="chat-following-sep" aria-hidden="true">·</span>{k}: {shortValue(v)}
        </span>
      ))}
    </>
  )
}

/**
 * A playbook being followed, as one line in the conversation: the `following` call and its result
 * (`followingCalls`). Drawn in the chat and the transcript alike, and kept when tool calls are hidden.
 * When the playbook has been edited since, its new version can be sent to the session; it goes
 * through the message box's own send (`requestSend`), so to the chat or the terminal as typed text would.
 */
export const FollowingRow = memo(function FollowingRow({ sessionId, call }: { sessionId: string; call: FollowingCall }): JSX.Element {
  const [open, setOpen] = useState(false)
  const list = usePlaybooks()
  const { header } = call
  if (header === null) {
    return (
      <div className="chat-row chat-following" data-testid="following-row" data-outcome="pending">
        <span className="chat-dot" aria-hidden="true" />
        <div className="chat-row-body chat-following-line">Following {call.name}…</div>
      </div>
    )
  }
  const notStarted = NOT_STARTED[header.outcome]
  if (notStarted !== undefined) {
    return (
      <div className="chat-row chat-following" data-testid="following-row" data-outcome={header.outcome}>
        <span className="chat-dot" aria-hidden="true" />
        <div className="chat-row-body chat-following-line">Not started {header.name} ({notStarted})</div>
      </div>
    )
  }
  const since = sinceThen(header, list)
  return (
    <div className="chat-row chat-following" data-testid="following-row" data-outcome={header.outcome}>
      <span className="chat-dot" aria-hidden="true" />
      <div className="chat-row-body">
        <div className="chat-following-line">
          <span className="chat-following-name">Following {header.name}</span>
          <Values values={header.values} />
          {call.timestampMs !== null && (
            <time className="chat-following-value" dateTime={new Date(call.timestampMs).toISOString()} title={formatMessageDateTime(call.timestampMs)}>
              <span className="chat-following-sep" aria-hidden="true">·</span>{formatMessageTime(call.timestampMs)}
            </time>
          )}
          {header.outcome === 'unasked' && <span className="chat-following-value"><span className="chat-following-sep" aria-hidden="true">·</span>no one was asked</span>}
          {since.kind === 'edited' && <span className="chat-following-value chat-following-note"><span className="chat-following-sep" aria-hidden="true">·</span>edited since it started</span>}
          {since.kind === 'removed' && <span className="chat-following-value chat-following-note"><span className="chat-following-sep" aria-hidden="true">·</span>removed since</span>}
          {call.text !== '' && (
            <span className="chat-following-value">
              <span className="chat-following-sep" aria-hidden="true">·</span>
              <button type="button" className="chat-following-toggle" aria-expanded={open} data-testid="following-show-text" onClick={() => { setOpen(!open) }}>
                {open ? 'Hide text' : 'Show text'}
              </button>
            </span>
          )}
          {since.kind === 'edited' && (
            <button
              type="button"
              className="btn small"
              data-testid="following-send-new"
              title="Send the session the playbook as it is now, with the same fill-ins"
              onClick={() => { requestSend(sessionId, newVersionMessage(since.now, header.values)) }}
            >
              Send the new version
            </button>
          )}
        </div>
        {open && <div className="chat-following-text" data-testid="following-text">{call.text}</div>}
      </div>
    </div>
  )
})
