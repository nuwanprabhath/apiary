import { Fragment, type JSX, memo, use, useCallback, useEffect, useRef, useState } from 'react'
import { textFromRegent, type ChatDecision, type ChatState, type QueuedMessage } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { PROVIDER_CAPABILITIES } from '@shared/domain/provider'
import { lastPrompt, type ChatItem } from '@shared/chatTimeline'
import { formatDuration } from '@shared/time'
import { AgentContext, TextBlock, useAgentName, useHandoverFrom, UserText } from '../../ui/message/MessageRow'
import { TurnEnding } from './TurnEnding'
import { QuietNotice } from './QuietNotice'
import { ChatError } from './ChatError'
import { ImageThumbnail } from '../../ui/message/TranscriptImage'
import { CompactSummaryMessage, LoadedMessage, PeerMessage, ScheduledMessage } from '../../ui/message/FoldedMessage'
import { ChevronIcon } from '../../ui/icons/ChevronIcon'
import { StreamingMarkdown } from './StreamingMarkdown'
import { MessageTime } from '../../ui/MessageTime'
import { ToolCall } from './ToolCall'
import { AskedQuestion } from './AskedQuestion'
import { ASK_USER_QUESTION, isAskInput } from '@shared/askQuestion'
import { PermissionCard } from './PermissionCard'
import { ElicitationCard } from './ElicitationCard'
import { FollowingRow } from './FollowingRow'
import { WorkingLine } from './WorkingLine'
import { sendChatNow } from '../../state/chatStore'
import { tooltip } from '@shared/text'

interface Props {
  /** The session the conversation is of: where a "Following" row sends a playbook's new version. */
  sessionId: SessionId
  items: ChatItem[]
  /** The session's chat, when it has run as one this launch — for what is live right now. */
  chat: ChatState | null
  /** The chat's queued messages the conversation does not show yet (`stillQueued`). */
  queued: QueuedMessage[]
  onOpenImage: (src: string) => void
  onDecide: (requestId: string, decision: ChatDecision) => void
  /** Claude is working in the session's terminal: the reply arrives through the JSONL, not `chat`. */
  terminalBusy?: boolean
  /** Shows the session's terminal; null when it is not running in one. */
  onShowTerminal?: (() => void) | null
  /** The terminal is showing a question, which its own card draws. */
  terminalAsking?: boolean
}

function QueuedSendButton({ sessionId, queuedId }: { sessionId: SessionId; queuedId: string }): JSX.Element | null {
  const agent = useAgentName()
  // Where a message sent mid-turn joins that turn, there is nothing to send sooner.
  if (PROVIDER_CAPABILITIES[use(AgentContext).provider].chat?.sendNow !== true) return null
  return (
    <button
      className="chat-queued-send-btn"
      onClick={() => { sendChatNow(sessionId, queuedId) }}
      title={`Send now, stopping the current turn first if ${agent} is still working`}
      data-testid="chat-queued-send-btn"
    >
      Send now
    </button>
  )
}

const Thought = memo(function Thought(
  { text, timing }: { text: string; timing: { seconds: number; tokens: number | null } | undefined },
): JSX.Element {
  const [open, setOpen] = useState(false)
  const label = timing === undefined
    ? 'Thought'
    : `Thought for ${formatDuration(timing.seconds * 1000)}${timing.tokens !== null ? ` · ${timing.tokens.toLocaleString()} tokens` : ''}`
  // Claude Code keeps only a signature for most thinking, so there is often nothing to expand.
  const hasText = text.trim() !== ''
  return (
    <div className="chat-row" data-testid="chat-thought">
      <span className="chat-dot" aria-hidden="true" />
      <div className="chat-row-body">
        {hasText
          ? <button className="chat-thought-toggle" aria-expanded={open} onClick={() => { setOpen(!open) }}>{label}</button>
          : <span className="chat-thought-label">{label}</span>}
        {open && <pre className="chat-thought-text">{text}</pre>}
      </div>
    </div>
  )
})

type Timing = { seconds: number; tokens: number | null } | undefined

/** `chatItems` rebuilds every item on each update, so rows are compared by what they draw. */
function sameItem(a: ChatItem, b: ChatItem): boolean {
  if (a === b) return true
  if (a.kind !== b.kind || a.key !== b.key) return false
  switch (a.kind) {
    case 'user': return b.kind === 'user' && a.text === b.text && a.timestampMs === b.timestampMs && a.images.join('\n') === b.images.join('\n')
    case 'text': return b.kind === 'text' && a.text === b.text && a.timestampMs === b.timestampMs
    case 'thinking': return b.kind === 'thinking' && a.text === b.text && a.uuid === b.uuid
    case 'tool': return b.kind === 'tool' && a.name === b.name
      && (a.input === b.input || JSON.stringify(a.input) === JSON.stringify(b.input))
      && a.result?.content === b.result?.content && a.result?.isError === b.result?.isError
    case 'interrupted': return true
    case 'notice': return b.kind === 'notice' && a.text === b.text && a.status === b.status
    case 'peer': return b.kind === 'peer' && a.text === b.text && a.from === b.from && a.timestampMs === b.timestampMs
    case 'loaded': return b.kind === 'loaded' && a.text === b.text && a.name === b.name
    case 'scheduled': return b.kind === 'scheduled' && a.text === b.text
    case 'compact_summary': return b.kind === 'compact_summary' && a.text === b.text
    case 'following': return b.kind === 'following' && a.name === b.name && a.text === b.text && a.timestampMs === b.timestampMs
      && JSON.stringify(a.header) === JSON.stringify(b.header)
  }
}

/** Longer than this, a notice (a local command's output, which hooks can stretch to pages, as
 *  `/compact` with a plugin's hooks does) shows its first line, and the line opens it. */
const NOTICE_FOLD_LINES = 2
const NOTICE_FOLD_CHARS = 240

function Notice({ text, status }: { text: string; status: string | null }): JSX.Element {
  const long = text.length > NOTICE_FOLD_CHARS || text.trim().split('\n').length > NOTICE_FOLD_LINES
  const [open, setOpen] = useState(false)
  const first = text.trim().split('\n')[0] ?? ''
  return (
    <div className="chat-row chat-notice" data-testid="chat-notice" data-status={status ?? ''}>
      <span className="chat-dot" aria-hidden="true" />
      <div className="chat-row-body">
        {long ? (
          <>
            <button
              type="button"
              className="chat-notice-toggle"
              data-testid="chat-notice-toggle"
              aria-expanded={open}
              title={open ? undefined : tooltip(first)}
              onClick={() => { setOpen(!open) }}
            >
              <span className="chat-notice-first">{first}</span>
              <span className="chat-notice-chevron" aria-hidden="true"><ChevronIcon expanded={open} /></span>
            </button>
            {open && <div className="chat-notice-rest">{text.trim().split('\n').slice(1).join('\n')}</div>}
          </>
        ) : text}
      </div>
    </div>
  )
}

/** How an unanswered question gets its answer: the chat's own card, or the session's terminal. */
interface Answering { asking: boolean; onShowTerminal: (() => void) | null }

function Interrupted(): JSX.Element {
  const agent = useAgentName()
  return <div className="chat-interrupted" data-testid="chat-interrupted">Interrupted — tell {agent} what to do instead.</div>
}

const Item = memo(function Item(
  { sessionId, item, timing, onOpenImage, answering }: { sessionId: SessionId; item: ChatItem; timing: Timing; onOpenImage: (src: string) => void; answering: Answering },
): JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <>
          <MessageTime ms={item.timestampMs} />
          <div className="chat-user" data-testid="chat-user" data-key={item.key} data-from-regent={textFromRegent(item.text) !== null ? 'true' : undefined}>
            {textFromRegent(item.text) !== null && <div className="chat-from-regent" data-testid="from-regent">From Regent</div>}
            <UserText text={textFromRegent(item.text) ?? item.text} onOpenImage={onOpenImage} />
            {item.images.map((src) => <ImageThumbnail key={src.slice(-32)} src={src} onOpen={onOpenImage} />)}
          </div>
        </>
      )
    case 'text':
      return (
        <>
          <div className="chat-row" data-testid="chat-text">
            <span className="chat-dot" aria-hidden="true" />
            <div className="chat-row-body"><MessageTime ms={item.timestampMs} inline /><TextBlock text={item.text} onOpenImage={onOpenImage} /></div>
          </div>
        </>
      )
    case 'thinking':
      return <Thought text={item.text} timing={timing} />
    case 'tool':
      if (item.name === ASK_USER_QUESTION && isAskInput(item.input)) {
        return <AskedQuestion input={item.input} result={item.result} asking={answering.asking} onShowTerminal={answering.onShowTerminal} />
      }
      return <ToolCall name={item.name} input={item.input} result={item.result} />
    case 'interrupted':
      return <Interrupted />
    case 'notice':
      return <Notice text={item.text} status={item.status} />
    case 'peer':
      return (
        <>
          <MessageTime ms={item.timestampMs} />
          <PeerMessage from={item.from} text={item.text} />
        </>
      )
    case 'loaded':
      return <LoadedMessage name={item.name} text={item.text} />
    case 'scheduled':
      return <ScheduledMessage text={item.text} />
    case 'compact_summary':
      return <CompactSummaryMessage text={item.text} />
    case 'following':
      return <FollowingRow sessionId={sessionId} call={item} />
  }
}, (prev, next) => prev.sessionId === next.sessionId && prev.timing?.seconds === next.timing?.seconds && prev.timing?.tokens === next.timing?.tokens
  && prev.onOpenImage === next.onOpenImage && prev.answering.asking === next.answering.asking
  && prev.answering.onShowTerminal === next.answering.onShowTerminal && sameItem(prev.item, next.item))

/**
 * The latest prompt, pinned once the message itself has scrolled out above. The pin has no height
 * of its own (the box hangs out of a zero-height sticky row), so it never moves the conversation.
 */
function StickyPrompt({ prompt }: { prompt: { key: string; text: string } }): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const [above, setAbove] = useState(false)
  useEffect(() => {
    const root = ref.current?.closest('.transcript') ?? null
    const target = root?.querySelector(`[data-key="${CSS.escape(prompt.key)}"]`) ?? null
    if (root === null || target === null) { setAbove(false); return }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry === undefined) return
      const rootTop = entry.rootBounds?.top ?? 0
      setAbove(!entry.isIntersecting && entry.boundingClientRect.top < rootTop)
    }, { root })
    observer.observe(target)
    return () => { observer.disconnect() }
  }, [prompt.key])
  return (
    <div className="chat-sticky" ref={ref}>
      {above && (
        <button
          className="chat-sticky-prompt"
          data-popup=""
          data-testid="chat-sticky-prompt"
          title="Go to this message"
          onClick={() => {
            const target = ref.current?.closest('.transcript')?.querySelector(`[data-key="${CSS.escape(prompt.key)}"]`)
            target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
          }}
        >
          {prompt.text}
        </button>
      )}
    </div>
  )
}

/** `Answering` that keeps its identity while nothing in it changes; the caller's show-terminal
 *  callback is new on every render, so rows hold a stable one that calls the latest. */
function useAnswering(asking: boolean, onShowTerminal: (() => void) | null): Answering {
  const latest = useRef(onShowTerminal)
  useEffect(() => { latest.current = onShowTerminal })
  const show = useCallback(() => { latest.current?.() }, [])
  const has = onShowTerminal !== null
  const [answering, setAnswering] = useState<Answering>({ asking, onShowTerminal: has ? show : null })
  if (answering.asking !== asking || (answering.onShowTerminal !== null) !== has) setAnswering({ asking, onShowTerminal: has ? show : null })
  return answering
}

/** Whether `busy` was already true when this mounted and has not stopped since: the view opened
 *  mid-turn, so it never saw the turn start. */
function useOpenedMidTurn(busy: boolean): boolean {
  const [midTurn, setMidTurn] = useState(busy)
  if (midTurn && !busy) setMidTurn(false)
  return midTurn
}

/** A note the engine adds to the running chat, which no file holds. Claude Code's recaps come
 *  from its file instead, and `ChatStatus` draws them. */
function LiveNotes({ live }: { live: ChatState['live'] | undefined }): JSX.Element {
  return (
    <>
      {live?.map((m) => m.blocks[0]?.type === 'recap'
        ? <div key={m.uuid} className="chat-interrupted" role="status" data-testid="chat-note">{m.blocks[0].text}</div>
        : null)}
    </>
  )
}

/** Everything above the live part comes from the session's JSONL; the live part (streamed reply,
 *  permission prompts, working line) comes from the chat process. */
export function ChatTimeline({ sessionId, items, chat, queued, onOpenImage, onDecide, terminalBusy = false, onShowTerminal = null, terminalAsking = false }: Props): JSX.Element {
  const prompt = lastPrompt(items)
  const handoverFrom = useHandoverFrom(prompt?.text ?? '')
  const streaming = chat?.streaming ?? null
  const busy = chat?.status === 'busy'
  const chatRunning = chat !== null && chat.status !== 'exited'
  const openedMidTurn = useOpenedMidTurn(terminalBusy)
  const answering = useAnswering(terminalAsking || (chat?.permissions.some((p) => p.toolName === ASK_USER_QUESTION) ?? false), chatRunning ? null : onShowTerminal)
  return (
    <div className="chat-timeline" data-testid="chat-timeline">
      {prompt !== null && <StickyPrompt prompt={handoverFrom === null ? prompt : { ...prompt, text: `Handover from ${handoverFrom}` }} />}
      {items.map((item) => <Item key={item.key} sessionId={sessionId} item={item} timing={item.kind === 'thinking' ? chat?.thoughts[item.uuid] : undefined} onOpenImage={onOpenImage} answering={answering} />)}
      <LiveNotes live={chat?.live} />
      {streaming !== null && streaming.text !== '' && (
        <div className="chat-row chat-streaming" data-testid="chat-streaming">
          <span className="chat-dot" aria-hidden="true" />
          <div className="chat-row-body"><StreamingMarkdown text={streaming.text} /></div>
        </div>
      )}
      {queued.map((q) => (
        <Fragment key={q.id}>
        <MessageTime ms={q.sentAt} />
        <div className="chat-user chat-queued" data-testid="chat-queued">
          <div className="chat-queued-content">
            <TextBlock text={q.text} onOpenImage={onOpenImage} />
          </div>
          <div className="chat-queued-actions">
            {'inTerminal' in q
              ? <span className="chat-queued-label">Queued in the terminal</span>
              : <span className="chat-queued-label">Queued</span>}
            {chat !== null && !('inTerminal' in q) && <QueuedSendButton sessionId={chat.sessionId} queuedId={q.id} />}
          </div>
        </div>
        </Fragment>
      ))}
      {chat?.permissions.map((p) => (
        <PermissionCard key={p.requestId} request={p} onDecide={(d) => { onDecide(p.requestId, d) }} />
      ))}
      {chat?.elicitations.map((e) => (
        <ElicitationCard key={e.requestId} sessionId={chat.sessionId} form={e} />
      ))}
      {busy && chat.quietSince !== null && <QuietNotice sessionId={chat.sessionId} since={chat.quietSince} />}
      {busy && chat.permissions.length === 0 && chat.elicitations.length === 0 && (
        <WorkingLine
          since={chat.turnStartedAt}
          thinkingTokens={streaming?.thinking === true ? streaming.thinkingTokens : null}
        />
      )}
      {!chatRunning && terminalBusy && (
        // Seen starting, the line times itself from when it appeared; opened mid-turn, from the
        // prompt that began the turn.
        <WorkingLine since={openedMidTurn ? prompt?.timestampMs ?? null : null} thinkingTokens={null} interruptible={false} />
      )}
      {chat !== null && !busy && chat.ended !== null && !(chat.status === 'exited' && chat.error !== null) && <TurnEnding ended={chat.ended} />}
      {chat?.status === 'exited' && chat.error !== null && <ChatError error={chat.error} />}
    </div>
  )
}
