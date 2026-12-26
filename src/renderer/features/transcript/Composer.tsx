import type { PtyId, SessionId } from '@shared/domain/ids'
import { type JSX, type KeyboardEvent, type RefObject, use, useCallback, useRef, useState } from 'react'
import type { ChatState } from '@shared/domain/chat'
import type { NewSessionInfo, SessionNode } from '@shared/types'
import { AccountPill, AgentChip, ContextRing, ModelPicker, ModeMenu, CommandPalette } from '../chat'
import { useCapabilities } from '../../state/providersStore'
import { AgentContext, useAgentName } from '../../ui/message/MessageRow'
import { AutoContinueBar, ScheduleBar } from '../schedule'
import { interruptChat } from '../../state/chatStore'
import { textSent, useTextSent } from '../../state/sendingStore'
import { sessionSentPrompts } from '../../state/transcript'
import { readDraft, writeDraft } from '../../state/uiState'
import { useSentHistory } from '../../ui/useSentHistory'
import { AttachmentStrip, imagesFrom, useImageAttachments } from './composerAttachments'
import { FoldButton, PeekButton, useComposerFold } from './composerFold'
import { ComposerActions } from './ComposerActions'
import { useChatChoices, type ChatChoices } from './useChatChoices'
import { useComposerHeight } from './useComposerHeight'
import { useComposerSend } from './useComposerSend'
import { useAskedFocus } from './useAskedFocus'
import { useTakeCarriedDraft } from './useTakeCarriedDraft'
import { useRequestedSend } from './useRequestedSend'
import { PlaybooksChip } from './PlaybooksChip'
import { useSessionModel } from '../../state/sessionModel'

interface Props {
  /** The pane this composer sits in; its message box folds per pane. */
  columnId: string
  session: SessionNode
  /** The pty this session's `claude` runs under, or null while it has none. */
  ptyId: PtyId | null
  /** Whether that process is actually running — false means the session needs resuming first. */
  running: boolean
  /** Resumes the session; resolves once the pty exists. */
  onResume: () => Promise<void>
  /** Brings the live terminal into view, so a sent message is visibly going somewhere. */
  onShowSession: () => void
  onOpenImage: (src: string) => void
  /** Send as a chat (the "Run sessions as a chat" setting) rather than into the terminal. */
  chatMode?: boolean
  /** The session's chat, when it has one. */
  chat?: ChatState | null
  /** Opens a terminal main started as a tab: `/login` in a chat starts one to sign in. */
  onSessionStarted?: (info: NewSessionInfo) => void
}

interface ChatControlsProps {
  sessionId: SessionId
  folderExists: boolean
  chat: ChatState | null
  chatRunning: boolean
  choices: ChatChoices
  text: string
  setText: (text: string) => void
  /** The "/" menu's keys, set while typing "/" has it open. */
  menuKeys: RefObject<((e: KeyboardEvent) => boolean) | null>
  focusInput: () => void
  send: (command?: string) => Promise<void>
}

function ChatControls(p: ChatControlsProps): JSX.Element {
  const { chat, choices, text } = p
  // Before the chat runs, the choices made for its start show.
  const live = p.chatRunning ? chat : null
  const { accounts } = useCapabilities(use(AgentContext).provider)
  return (
    <>
      <CommandPalette
        sessionId={p.sessionId}
        commands={live !== null ? live.commands : null}
        folderExists={p.folderExists}
        onFocusBox={p.focusInput}
        composerText={text}
        keyHandler={p.menuKeys}
        onRun={(command) => {
          void p.send(command)
          if (text.startsWith('/')) p.setText('')
        }}
        onInsert={(command) => {
          p.setText(command)
          p.focusInput()
        }}
      />
      {chat !== null && chat.contextUsed !== null && chat.contextWindow !== null && chat.contextWindow > 0 && (
        <ContextRing used={chat.contextUsed} window={chat.contextWindow} />
      )}
      <AgentChip sessionId={chat?.sessionId ?? p.sessionId} />
      <ModelPicker
        model={live !== null ? live.model : (choices.startModel === 'default' ? choices.terminalModel?.model ?? null : choices.startModel)}
        effort={live !== null ? live.effort : choices.startEffort ?? (choices.startModel === 'default' ? choices.terminalModel?.effort ?? null : null)}
        models={live !== null ? live.models : null}
        onModel={choices.chooseChatModel}
        onEffort={choices.chooseEffort}
      />
      {accounts.customConfigDir && <AccountPill sessionId={p.sessionId} />}
    </>
  )
}

/** What the empty message box says: why it cannot take a message, or claude's suggestion, or how to use it. */
function placeholderFor(agent: string, folderExists: boolean, busy: boolean, suggestion: string | null): string {
  if (!folderExists) return 'This session’s folder no longer exists'
  if (busy) return 'Queue another message… (Esc to interrupt)'
  if (suggestion !== null) return `${suggestion}   (Tab to use)`
  return `Message ${agent} — paste an image, Enter to send, Shift+Enter for a new line`
}

/** The line beside Send: where a message goes when that is not plain from what is on screen. */
function hintFor(agent: string, chatMode: boolean, chatRunning: boolean, running: boolean): string {
  if (!chatMode) return running ? 'Goes to the running session' : 'Sending will resume this session first'
  if (chatRunning) return ''
  return running ? `Running in its terminal — sending moves it here once ${agent} is idle` : 'Sending resumes this session as a chat'
}

/** Whether playbooks reach the pane's agent in the surface messages go to. */
function useHasPlaybooks(chatMode: boolean): boolean {
  const caps = useCapabilities(use(AgentContext).provider)
  return (chatMode ? caps.chat?.playbooks : caps.terminal?.playbooks) === true
}

/**
 * The chat box under the transcript. Everything typed is delivered into the same `claude --resume`
 * process the Terminal tab shows, as a paste followed by a return, so the session's JSONL stays the
 * one source of truth. Pasted images are written to disk and the message carries their paths.
 */
export function Composer({
  columnId, session, ptyId, running, onResume, onShowSession, onOpenImage, chatMode = false, chat = null, onSessionStarted,
}: Props): JSX.Element {
  // The unsent text belongs to the session, not to this box: it comes back after a tab switch, or in
  // another window the tab is dragged to (`readDraft`, `state/uiState.ts`).
  const [text, setText] = useState(() => readDraft(session.sessionId))
  const editText = useCallback((next: string): void => {
    setText(next)
    writeDraft(session.sessionId, next)
  }, [session.sessionId])
  const chatRunning = chat !== null && chat.status !== 'exited'
  const busy = chat?.status === 'busy'
  const agent = useAgentName()
  const playbooks = useHasPlaybooks(chatMode)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  useTakeCarriedDraft(session.sessionId, setText, textareaRef)
  useAskedFocus(session.sessionId, textareaRef)
  const fold = useComposerFold(textareaRef, columnId)
  const { collapsed, inputId } = fold
  // Sees Up/Down/Enter/Escape first.
  const menuKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null)
  const { dragging, boxStyle, separatorProps, fitAgain } = useComposerHeight(textareaRef)
  const { attachments, addImages, removeImage, clear } = useImageAttachments()
  const terminalModel = useSessionModel(session.sessionId)
  const choices = useChatChoices(chat, chatRunning, session.sessionId, running ? terminalModel : null)
  const loadSent = useCallback(() => sessionSentPrompts(session.sessionId), [session.sessionId])
  const history = useSentHistory(loadSent, editText)
  const onSent = useCallback(() => { history.sent(text); editText(''); clear(); textSent(session.sessionId, text) }, [clear, history, editText, text, session.sessionId])
  useTextSent(session.sessionId, useCallback((sent) => { setText((now) => (sent === null || now === sent ? '' : now)) }, []))
  const { sending, send } = useComposerSend({
    session, ptyId, running, onResume, onShowSession, chatMode, chat, chatRunning, choices, text, attachments, onSent, onSessionStarted,
  })

  useRequestedSend(session.sessionId, send)

  // claude's guess at the next message, greyed in the empty box while it is idle; Tab takes it.
  const suggestion = chatMode && chatRunning && !busy && text === '' && attachments.length === 0 ? chat?.promptSuggestion ?? null : null

  const interrupt = useCallback((): void => {
    interruptChat(chat?.sessionId ?? session.sessionId)
  }, [chat?.sessionId, session.sessionId])

  const hint = hintFor(agent, chatMode, chatRunning, running)

  return (
    <div className="composer" data-testid="composer">
      <ScheduleBar sessionId={session.sessionId} />
      <AutoContinueBar sessionId={session.sessionId} />
      {!collapsed && (
        <div
          className="composer-resize"
          data-testid="composer-resize"
          data-dragging={dragging}
          title="Drag to resize · double-click to fit the text again"
          {...separatorProps}
          onDoubleClick={fitAgain}
        />
      )}
      {!collapsed && attachments.length > 0 && (
        <AttachmentStrip attachments={attachments} onOpenImage={onOpenImage} onRemove={removeImage} />
      )}

      {!collapsed && <textarea
        ref={textareaRef}
        id={inputId}
        className="composer-input"
        data-testid="composer-input"
        style={boxStyle}
        placeholder={placeholderFor(agent, session.cwdExists, busy, suggestion)}
        data-suggestion={suggestion ?? undefined}
        disabled={!session.cwdExists || sending}
        value={text}
        onChange={(e) => { history.edited(); editText(e.target.value) }}
        onPaste={(e) => {
          const images = imagesFrom(e.clipboardData)
          if (images.length === 0) return
          e.preventDefault()
          void addImages(images)
        }}
        onDragOver={(e) => { if (imagesFrom(e.dataTransfer).length > 0) e.preventDefault() }}
        onDrop={(e) => {
          const images = imagesFrom(e.dataTransfer)
          if (images.length === 0) return
          e.preventDefault()
          void addImages(images)
        }}
        onKeyDown={(e) => {
          if (chatMode && menuKeys.current?.(e) === true) { e.preventDefault(); return }
          if (e.key === 'Tab' && !e.shiftKey && suggestion !== null) { e.preventDefault(); editText(suggestion); return }
          if (e.key === 'Escape' && busy) { e.preventDefault(); interrupt(); return }
          if (history.onKey(e)) { e.preventDefault(); return }
          if (e.key !== 'Enter' || e.shiftKey) return
          e.preventDefault()
          void send()
        }}
      />}

      <ComposerActions
        ptyId={ptyId}
        running={running}
        chatMode={chatMode}
        busy={busy}
        hint={hint}
        leading={<FoldButton fold={fold} />}
        peek={collapsed ? <PeekButton fold={fold} draft={text} /> : null}
        chatControls={chatMode && (
          <ChatControls
            sessionId={session.sessionId}
            folderExists={session.cwdExists}
            chat={chat}
            chatRunning={chatRunning}
            choices={choices}
            text={text}
            setText={editText}
            menuKeys={menuKeys}
            focusInput={() => { textareaRef.current?.focus() }}
            send={send}
          />
        )}
        playbooks={playbooks && <PlaybooksChip sessionId={session.sessionId} running={chatRunning || running} send={send} />}
        modeMenu={chatMode && <ModeMenu mode={choices.mode} onMode={choices.chooseMode} />}
        sendDisabled={!session.cwdExists || sending || (text.trim() === '' && attachments.length === 0)}
        sending={sending}
        send={() => { void send() }}
        interrupt={interrupt}
      />
    </div>
  )
}
