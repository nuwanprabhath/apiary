import { lastPathSegment } from '@shared/text'
import { replyChoices, mrDeskButtons, type ActionButton } from '@shared/replyButtons'
import { ReplyPicker } from './ReplyPicker'
import { type JSX, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { referenceProject } from '@shared/mentions/gitlabProject'
import { RepoMentionsProvider } from '../../ui/message/FileMentions'
import { SESSION_LINK_PREFIX, type ResidentMessage, type ResidentStatus, type SessionHit } from '@shared/domain/residents'
import { useAppSettings } from '../../state/settingsStore'
import { takeResidentShow, useResidentPopup } from '../../state/residentPopup'
import { useResidentKinds } from '../../state/residentSettings'
import { treeStore } from '../../state/treeStore'
import { BusyGlyph } from '../../ui/BusyGlyph'
import { MessageTime } from '../../ui/MessageTime'
import { IMAGE_PATH_LINE, TranscriptImageFile } from '../../ui/message/TranscriptImage'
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

/**
 * What the person sent: plain text, with each line that is just the path of an image (how the
 * message box sends a pasted one) shown as its thumbnail, as the session transcript shows it.
 */
function UserText({ text, onOpenImage }: { text: string; onOpenImage: (src: string) => void }): JSX.Element {
  const lines = text.split('\n')
  const images = lines.flatMap((l) => { const m = IMAGE_PATH_LINE.exec(l); return m === null ? [] : [m[1] ?? ''] })
  const words = lines.filter((l) => !IMAGE_PATH_LINE.test(l)).join('\n').trim()
  return (
    <>
      {words !== '' && <div className="resident-msg resident-msg-user">{words}</div>}
      {images.length > 0 && (
        <div className="resident-msg-images" data-testid="resident-msg-images">
          {images.map((path) => <TranscriptImageFile key={path} path={path} fallbackText={path} onOpen={onOpenImage} />)}
        </div>
      )}
    </>
  )
}

function Message({ message, hits, chips, onOpen, onOpenImage, highlighted, working, onReply, newest, approves, draft, onDraft }: {
  draft: string
  onDraft: (text: string) => void
  message: ResidentMessage
  /** The resident's kind approves MRs, so "okay to approve" lines earn Approve and Publish buttons. */
  approves: boolean
  /** The newest assistant message, the only one whose reply buttons still answer what it asked. */
  newest: boolean
  hits: readonly SessionHit[] | undefined
  chips: LinkChips
  onOpen: (id: SessionId) => void
  onOpenImage: (src: string) => void
  highlighted: boolean
  working: boolean
  onReply: (text: string) => void
}): JSX.Element | null {
  const [replied, setReplied] = useState(false)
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
  if (message.note === true) {
    return <div className="resident-action resident-note" data-testid="resident-note">{message.text}<MessageTime ms={message.at} inline /></div>
  }
  if (message.role === 'user') {
    return (
      <>
        <MessageTime ms={message.at} />
        {message.via === 'slack' && <span className="resident-via" data-testid="resident-via">via Slack</span>}
        <UserText text={message.text} onOpenImage={onOpenImage} />
        {hits !== undefined && hits.length > 0 && <HitCards hits={hits} onOpen={onOpen} />}
      </>
    )
  }
  if (message.text === '') return null
  const live = !message.streaming && newest
  const suggestions: ActionButton[] = live && approves ? mrDeskButtons(message.text) : []
  const buttoned = new Set(suggestions.map((b) => b.send.toLowerCase()))
  const choices = live ? replyChoices(message.text).filter((c) => !buttoned.has(c.send.toLowerCase())) : []
  return (
    <div className="resident-msg resident-msg-assistant" data-message-id={message.id} data-highlighted={highlighted ? 'true' : undefined}>
      <MessageTime ms={message.at} inline />
      <MarkdownText text={message.text} chips={chips} />
      {suggestions.length > 0 && (
        <div className="resident-replies">
          {suggestions.map((b) => (
            <button
              key={b.send} type="button" className="btn small resident-reply" data-testid="resident-reply-button" aria-label={`Reply ${b.send}`}
              disabled={replied || working} onClick={() => { setReplied(true); onReply(b.send) }}
            >{b.label}</button>
          ))}
        </div>
      )}
      {choices.length > 0 && <ReplyPicker choices={choices} draft={draft} onDraft={onDraft} disabled={working} />}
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
export function ResidentConversation({ resident, messages: all, hits, onOpen, onOpenImage, onExample, onReply, draft, onDraft }: {
  draft: string
  onDraft: (text: string) => void
  resident: ResidentStatus
  messages: readonly ResidentMessage[]
  hits: ReadonlyMap<string, readonly SessionHit[]>
  onOpen: (id: SessionId) => void
  onOpenImage: (src: string) => void
  onExample: (text: string) => void
  onReply: (text: string) => void
}): JSX.Element {
  // A turn that found nothing to do is kept in the history and the Activity tab, not drawn here.
  const messages = useMemo(() => all.filter((m) => m.quiet !== true), [all])
  const body = useRef<HTMLDivElement | null>(null)
  const atBottom = useRef(true)
  const working = resident.state === 'working'
  // What the person just asked for (a message, a quick action) brings the end into view even when they had scrolled up.
  const askedLast = messages.at(-1)?.role === 'user'
  const newestAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && m.action !== true && m.note !== true)?.id
  useLayoutEffect(() => {
    if (askedLast) atBottom.current = true
    if (atBottom.current && body.current !== null) body.current.scrollTop = body.current.scrollHeight
  }, [messages, hits, working, askedLast])
  // A popup made smaller, or a field that grew, would otherwise cover the last line of a chat read at its end.
  useEffect(() => {
    const el = body.current
    if (el === null) return
    const observer = new ResizeObserver(() => { if (atBottom.current) el.scrollTop = el.scrollHeight })
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])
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
  const kinds = useResidentKinds()
  const repo = useMemo(() => referenceProject(resident.id, settings.residents.map((config) => ({
    config, projectKey: kinds.find((k) => k.id === config.kind)?.optionFields.find((f) => f.linksReferences === true)?.key,
  }))), [resident.id, settings.residents, kinds])
  const approves = kinds.find((k) => k.id === resident.kind)?.approvesMrs === true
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
              <button key={text} type="button" className="resident-example" onClick={() => { onExample(text) }}>{text}</button>
            ))}
          </div>
        )
        : messages.map((m) => <Message key={m.id} message={m} hits={hits.get(m.id)} chips={chips} onOpen={onOpen} onOpenImage={onOpenImage} highlighted={m.id === highlighted} working={working} onReply={onReply} newest={m.id === newestAssistant} approves={approves} draft={draft} onDraft={onDraft} />)}
      {working && <WorkingLine resident={resident} />}
      {copyMenu}
    </div>
    </div>
    </RepoMentionsProvider>
  )
}
