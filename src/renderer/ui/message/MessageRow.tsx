import { createContext, type JSX, memo, use, useMemo, useState } from 'react'
import type { TranscriptMessage } from '@shared/types'
import { textFromRegent } from '@shared/domain/chat'
import type { SessionProvider } from '@shared/domain/ids'
import { CHOSEN_BUSY, type ProviderBusy } from '@shared/domain/busyAnimation'
import { HANDOVER_CLOSING_LINE } from '@shared/domain/provider'
import { agentText, PROVIDERS } from '@shared/providers'
import { carryOnNoteShown } from '@shared/carryOnNote'
import { imagePathOf } from '@shared/imagePath'
import { FOLLOWING_TOOL, parseFollowingHeader } from '@shared/playbooks/followingHeader'
import { MessageTime } from '../MessageTime'
import { ToolBlock } from './ToolBlock'
import { MarkdownText } from './MarkdownText'
import { CompactSummaryMessage, HandoverMessage, LoadedMessage, PeerMessage, ScheduledMessage } from './FoldedMessage'
import { ImageThumbnail, TranscriptImageFile } from './TranscriptImage'

/**
 * A text block, with any line that is just the path to an image shown as a thumbnail: the composer
 * sends a pasted image to Claude as a path on its own line.
 */
export function TextBlock(
  { text, onOpenImage }: { text: string; onOpenImage: (src: string) => void },
): JSX.Element {
  const segments = useMemo(() => {
    const result: Array<{ kind: 'text' | 'image'; value: string }> = []
    for (const line of carryOnNoteShown(text).split('\n')) {
      const path = imagePathOf(line)
      if (path !== null) {
        result.push({ kind: 'image', value: path })
        continue
      }
      const last = result[result.length - 1]
      if (last?.kind === 'text') last.value += '\n' + line
      else result.push({ kind: 'text', value: line })
    }
    return result
  }, [text])

  return (
    <>
      {segments.map((seg, i) => (seg.kind === 'image'
        // eslint-disable-next-line @eslint-react/no-array-index-key -- segments have no identity; re-derived in a fixed order from `text` each render
        ? <TranscriptImageFile key={i} path={seg.value} fallbackText={seg.value} onOpen={onOpenImage} />
        // eslint-disable-next-line @eslint-react/no-array-index-key -- segments have no identity; re-derived in a fixed order from `text` each render
        : seg.value.trim() === '' ? null : <MarkdownText key={i} text={seg.value} />))}
    </>
  )
}

/** Whose conversation a pane shows. Claude alone, for anything drawn outside a pane. */
export interface AgentPane {
  provider: SessionProvider
  /** The agent this session was switched from, when it carries on another; null when it does not. */
  handoverFrom: string | null
  /** Starts a new session of the same agent in the same folder. */
  continueInNew: () => void
}

export const AgentContext = createContext<AgentPane>({ provider: 'claude', handoverFrom: null, continueInNew: () => {} })

/** The name the pane's agent goes by, for any sentence about it. */
export function useAgentName(): string {
  return agentText(use(AgentContext).provider).label
}

/** The glyph and words of the pane's agent at work. */
export function useAgentBusy(): ProviderBusy {
  const { provider } = use(AgentContext)
  return provider === 'unknown' ? CHOSEN_BUSY : PROVIDERS[provider].busy
}

/** How Apiary's own draft note opens (`main/sessions/handover.ts`); an agent's note ends with the closing line. */
const DRAFT_OPENING = 'This work was started with '

/** The previous agent's name when `text` is the handover note this session began with, else null. */
export function useHandoverFrom(text: string): string | null {
  const { handoverFrom } = use(AgentContext)
  return text.includes(HANDOVER_CLOSING_LINE) || text.startsWith(DRAFT_OPENING) ? handoverFrom : null
}

/** A person's text: a handover note folded, anything else as it is. */
export function UserText({ text, onOpenImage }: { text: string; onOpenImage: (src: string) => void }): JSX.Element {
  const from = useHandoverFrom(text)
  return from === null ? <TextBlock text={text} onOpenImage={onOpenImage} /> : <HandoverMessage from={from} text={text} />
}

/** One text block of a message: yours may be a handover note, or relayed by Regent. */
function SaidText({ role, first, text, onOpenImage }: {
  role: TranscriptMessage['role']
  first: boolean
  text: string
  onOpenImage: (src: string) => void
}): JSX.Element {
  if (role !== 'user') return <TextBlock text={text} onOpenImage={onOpenImage} />
  return <UserText text={(first ? textFromRegent(text) : null) ?? text} onOpenImage={onOpenImage} />
}

function summarise(input: unknown): string {
  if (typeof input === 'string') return input
  try {
    return JSON.stringify(input, null, 2)
  } catch {
    return String(input)
  }
}

/** `input` never changes after the message is parsed, so its summary is computed once per block. */
function ToolUseBlock({ name, input }: { name: string; input: unknown }): JSX.Element {
  const detail = useMemo(() => summarise(input), [input])
  return <ToolBlock name={name} detail={detail} />
}

/**
 * Draws a playbook `following` call, by its tool-use id, as one row with its result; null for one it
 * does not know. The transcript (a feature) provides it; without it a call draws as any other. It
 * changes with the messages, so only a `following` call reads it: a context a row read would
 * re-render every memoized row on each arrival.
 */
export const FollowingCallContext = createContext<((toolUseId: string) => JSX.Element | null) | null>(null)

/** Whether this view draws `following` calls as rows (`FollowingCallContext`); fixed for a view, so rows may read it. */
export const DrawsFollowingContext = createContext(false)

function FollowingToolUse({ id, name, input }: { id: string; name: string; input: unknown }): JSX.Element {
  const view = use(FollowingCallContext)
  return view?.(id) ?? <ToolUseBlock name={name} input={input} />
}

/** A tool call; a `following` one is its row, which carries the result too, where the transcript draws those. */
function ToolUse({ id, name, input }: { id: string; name: string; input: unknown }): JSX.Element {
  return name === FOLLOWING_TOOL ? <FollowingToolUse id={id} name={name} input={input} /> : <ToolUseBlock name={name} input={input} />
}

/** A tool result: nothing when it is a `following` result its call's row already shows. */
function ResultBlock({ content, isError }: { content: string; isError: boolean }): JSX.Element | null {
  if (use(DrawsFollowingContext) && parseFollowingHeader(content) !== null) return null
  return <ToolBlock name={isError ? 'Result (error)' : 'Result'} detail={content} isError={isError} />
}

// `mergeLatestPage` keeps object identity for messages already in the list, and `onOpenImage` is a
// stable setState function, so memo skips the row on every ~1s live-refresh tick.
export const MessageRow = memo(function MessageRowContent(
  { message, onOpenImage }: { message: TranscriptMessage; onOpenImage: (src: string) => void },
): JSX.Element | null {
  const [showThinking, setShowThinking] = useState(false)
  const agentName = useAgentName()
  // A turn's end and a recap are the chat view's (ChatStatus); this view has no place for them.
  if (message.blocks.every((b) => b.type === 'turn_end' || b.type === 'recap' || b.type === 'task_ended')) return null
  // A message that only carried playbook `following` results: the calls' rows already show them.
  const drawsFollowing = use(DrawsFollowingContext)
  if (drawsFollowing && message.blocks.every((b) => b.type === 'tool_result' && parseFollowingHeader(b.content) !== null)) return null

  const first = message.blocks[0]
  const fromRegent = message.role === 'user' && first?.type === 'text' && textFromRegent(first.text) !== null

  return (
    <article
      className="message"
      data-testid="message"
      data-role={message.role}
      data-sidechain={message.isSidechain}
      data-index={message.index}
    >
      {message.role === 'user' && <MessageTime ms={message.timestampMs} />}
      <div className="message-role">{message.role === 'user' ? (fromRegent ? 'From Regent' : 'You') : agentName}</div>
      <div className="message-body">
        {message.role !== 'user' && message.blocks.some((b) => b.type === 'text') && <MessageTime ms={message.timestampMs} inline />}
        {message.blocks.map((block, i) => {
          switch (block.type) {
            case 'text':
              // eslint-disable-next-line @eslint-react/no-array-index-key -- blocks have no identity; this message's block order is fixed
              return <SaidText key={i} role={message.role} first={i === 0} text={block.text} onOpenImage={onOpenImage} />
            case 'image':
              // eslint-disable-next-line @eslint-react/no-array-index-key -- blocks have no identity; this message's block order is fixed
              return <ImageThumbnail key={i} src={block.dataUrl} onOpen={onOpenImage} />
            case 'thinking':
              return (
                // eslint-disable-next-line @eslint-react/no-array-index-key -- blocks have no identity; this message's block order is fixed
                <div key={i} className="thinking" data-testid="thinking-block">
                  <button className="thinking-toggle" onClick={() => setShowThinking(!showThinking)}>
                    {showThinking ? 'Hide thinking' : 'Show thinking'}
                  </button>
                  {showThinking && <pre className="tool-body">{block.text}</pre>}
                </div>
              )
            case 'tool_use':
              // eslint-disable-next-line @eslint-react/no-array-index-key -- blocks have no identity; this message's block order is fixed
              return <ToolUse key={i} id={block.id} name={block.name} input={block.input} />
            case 'tool_result':
              // eslint-disable-next-line @eslint-react/no-array-index-key -- blocks have no identity; this message's block order is fixed
              return <ResultBlock key={i} content={block.content} isError={block.isError} />
            case 'peer_message':
              // A peer message is one block, the message's only one.
              return <PeerMessage key="peer" from={block.from} text={block.text} />
            case 'loaded_context':
              // Likewise one block, the message's only one.
              return <LoadedMessage key="loaded" name={block.name} text={block.text} />
            case 'scheduled_prompt':
              return <ScheduledMessage key="scheduled" text={block.text} />
            case 'compact_summary':
              return <CompactSummaryMessage key="summary" text={block.text} />
            case 'turn_end':
            case 'recap':
            case 'task_ended':
              return null
          }
        })}
      </div>
    </article>
  )
})
