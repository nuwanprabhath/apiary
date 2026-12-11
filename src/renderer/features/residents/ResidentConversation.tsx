import { lastPathSegment } from '@shared/text'
import { type JSX, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { gitlabProjectWebLocation } from '@shared/mentions/gitlabProject'
import { RepoMentionsProvider } from '../../ui/message/FileMentions'
import { SESSION_LINK_PREFIX, type ResidentMessage, type ResidentStatus, type SessionHit } from '@shared/domain/residents'
import { useAppSettings } from '../../state/settingsStore'
import { takeResidentShow, useResidentPopup } from '../../state/residentPopup'
import { useResidentKinds } from '../../state/residentSettings'
import { treeStore } from '../../state/treeStore'
import { BusyGlyph } from '../../ui/BusyGlyph'
import { MessageTime } from '../../ui/MessageTime'
import { useCopyOnSelect } from '../chat'
import { FindBar, useTranscriptFind } from '../transcript'
import { type LinkChips, MarkdownText } from '../../ui/message/MarkdownText'

const EXAMPLES = [
  'Open the session for !1175',
  'Where did we discuss the API interface design?',
  'What auth did we design between core and wildobs?',
]
const MAX_HITS = 3
/** How close to the bottom still counts as "at the bottom", so a stream keeps it there. */
const STICK_PX = 24

/** Why the index matched a session, in a word or two. */
function reasonTag(hit: SessionHit): string {
  switch (hit.reason) {
    case 'ref': return hit.snippet ?? 'linked'
    case 'topic': return hit.topic ?? 'topic'
    case 'text': return 'mentioned'
    case 'title': return 'name'
  }
}

function HitCards({ hits, onOpen }: { hits: readonly SessionHit[]; onOpen: (id: SessionId) => void }): JSX.Element {
  return (
    <div className="resident-hits">
      <span className="resident-hits-label">Possible matches</span>
      {hits.slice(0, MAX_HITS).map((hit) => (
        <button key={hit.sessionId} type="button" className="resident-hit" data-testid="resident-hit" onClick={() => { onOpen(hit.sessionId) }}>
          <span className="resident-hit-title">{hit.title}</span>
          {/* The folder's own name, as the sidebar shows it; the full path is the hover. */}
          <span className="resident-hit-where" title={hit.folder}>
            {hit.branch === null ? lastPathSegment(hit.folder) : `${lastPathSegment(hit.folder)} · ${hit.branch}`}
          </span>
          <span className="resident-hit-reason" title={reasonTag(hit)}>{reasonTag(hit)}</span>
        </button>
      ))}
    </div>
  )
}

function Message({ message, hits, chips, onOpen, highlighted }: {
  message: ResidentMessage
  hits: readonly SessionHit[] | undefined
  chips: LinkChips
  onOpen: (id: SessionId) => void
  highlighted: boolean
}): JSX.Element | null {
  // When it was said, as the session chat shows it: a line above what the person sent, and floated
  // on the first line of a reply.
  if (message.action === true) {
    return (
      <>
        <MessageTime ms={message.at} />
        <div className="resident-action" data-testid="resident-action">{message.text}</div>
      </>
    )
  }
  if (message.note === true) return <div className="resident-action resident-note" data-testid="resident-note">{message.text}</div>
  if (message.role === 'user') {
    return (
      <>
        <MessageTime ms={message.at} />
        {message.via === 'slack' && <span className="resident-via" data-testid="resident-via">via Slack</span>}
        <div className="resident-msg resident-msg-user">{message.text}</div>
        {hits !== undefined && hits.length > 0 && <HitCards hits={hits} onOpen={onOpen} />}
      </>
    )
  }
  if (message.text === '') return null
  return (
    <div className="resident-msg resident-msg-assistant" data-message-id={message.id} data-highlighted={highlighted ? 'true' : undefined}>
      <MessageTime ms={message.at} inline />
      <MarkdownText text={message.text} chips={chips} />
    </div>
  )
}

/**
 * The last row while the resident works: the person's busy animation and what it is doing. It is
 * its own row, not part of a streaming answer, so a cycle Apiary started, a long shell command or
 * a helper still shows one.
 */
function WorkingLine({ resident }: { resident: ResidentStatus }): JSX.Element {
  const { busyAnimation, busyAnimationColor } = useAppSettings()
  return (
    <div className="resident-streaming" data-testid="resident-working" role="status">
      <BusyGlyph animation={busyAnimation} color={busyAnimationColor} />
      <span className="resident-streaming-text">{resident.activity ?? 'Working…'}</span>
    </div>
  )
}

/** How long a message "Show the update" scrolled to stays highlighted: the flash's length and a little more. */
const HIGHLIGHT_MS = 2000
/** Room above a shown message, so its ring is not cut by the top of the chat. */
const SHOWN_GAP_PX = 8

/**
 * The message "Show the update" asked for (`showResidentMessage`): once it is in the history, it is
 * scrolled to the top of the chat (which then stops following the end) and highlighted for a moment.
 * Runs after the stick-to-bottom effect, so it wins on the render that shows it.
 */
function useShownMessage(
  residentId: string, messages: readonly ResidentMessage[], body: RefObject<HTMLDivElement | null>, atBottom: RefObject<boolean>,
): string | null {
  const { show } = useResidentPopup()
  const [highlighted, setHighlighted] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (show?.residentId !== residentId || !messages.some((m) => m.id === show.messageId)) return
    const id = takeResidentShow(residentId)
    const el = id === null ? null : body.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`) ?? null
    if (id === null || el === null || body.current === null) return
    atBottom.current = false
    body.current.scrollTop += el.getBoundingClientRect().top - body.current.getBoundingClientRect().top - SHOWN_GAP_PX
    setHighlighted(id)
  }, [show, residentId, messages, body, atBottom])
  useEffect(() => {
    if (highlighted === null) return
    const timer = setTimeout(() => { setHighlighted(null) }, HIGHLIGHT_MS)
    return () => { clearTimeout(timer) }
  }, [highlighted])
  return highlighted
}

/**
 * The chat: the person's messages on the right, the resident's in markdown on the left with its
 * session links drawn as chips, and the instant matches under the message they answer. Sticks to
 * the bottom as an answer streams unless the person scrolled up.
 */
export function ResidentConversation({ resident, messages, hits, onOpen, onExample }: {
  resident: ResidentStatus
  messages: readonly ResidentMessage[]
  hits: ReadonlyMap<string, readonly SessionHit[]>
  onOpen: (id: SessionId) => void
  onExample: (text: string) => void
}): JSX.Element {
  const body = useRef<HTMLDivElement | null>(null)
  const atBottom = useRef(true)
  const working = resident.state === 'working'
  // What the person just asked for (a message, a quick action) brings the end into view even when they had scrolled up.
  const askedLast = messages.at(-1)?.role === 'user'
  useLayoutEffect(() => {
    if (askedLast) atBottom.current = true
    if (atBottom.current && body.current !== null) body.current.scrollTop = body.current.scrollHeight
  }, [messages, hits, working, askedLast])
  const highlighted = useShownMessage(resident.id, messages, body, atBottom)
  const { onContextMenu, menu: copyMenu } = useCopyOnSelect(body)
  const chips = useMemo<LinkChips>(() => ({
    prefix: SESSION_LINK_PREFIX,
    className: 'resident-session-chip',
    testId: 'resident-session-chip',
    labelOf: (id) => treeStore.findSessionById(id)?.title ?? null,
    onOpen: (id) => { onOpen(id as SessionId) },
  }), [onOpen])
  const settings = useAppSettings()
  const config = settings.residents.find((c) => c.id === resident.id)
  const projectKey = useResidentKinds().find((k) => k.id === config?.kind)?.optionFields.find((f) => f.linksReferences === true)?.key
  const project = projectKey === undefined ? '' : (config?.options[projectKey] ?? '')
  const repo = useMemo(() => gitlabProjectWebLocation(project), [project])
  const find = useTranscriptFind({ containerRef: body, visible: true, sessionId: null, contentKey: messages, scope: '.resident-popup' })
  return (
    <RepoMentionsProvider repo={repo}>
    <div className="resident-conversation">
    {find.open && <FindBar find={find} />}
    <div
      ref={body}
      className="resident-popup-body"
      data-testid="resident-conversation"
      tabIndex={-1}
      onContextMenu={onContextMenu}
      onScroll={(e) => {
        const el = e.currentTarget
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX
      }}
    >
      {messages.length === 0 && !working
        ? (
          <div className="resident-empty">
            <p>Ask {resident.name} to find a session, or to answer from them.</p>
            {EXAMPLES.map((text) => (
              <button key={text} type="button" className="btn small resident-example" onClick={() => { onExample(text) }}>{text}</button>
            ))}
          </div>
        )
        : messages.map((m) => <Message key={m.id} message={m} hits={hits.get(m.id)} chips={chips} onOpen={onOpen} highlighted={m.id === highlighted} />)}
      {working && <WorkingLine resident={resident} />}
      {copyMenu}
    </div>
    </div>
    </RepoMentionsProvider>
  )
}
