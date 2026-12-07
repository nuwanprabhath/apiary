import type { PtyId } from '@shared/domain/ids'
import { type JSX, useCallback } from 'react'
import type { ChatDecision } from '@shared/domain/chat'
import { useChat, useChatMode, answerChatRequest } from '../../state/chatStore'
import type { NewSessionInfo, SessionNode } from '@shared/types'
import type { Column, OpenTab } from '../../state/columns'
import { Transcript, Composer } from '../transcript'
import { TerminalView } from '../terminal'
import { AsideCard, McpCard, TerminalNoticeCard, TerminalQuestionCard } from '../chat'
import { PendingChat } from './PendingChat'
import { useCarryTypedInput } from './useCarryTypedInput'
import type { PendingTabInfo } from './paneTypes'

/** The session's centre pane: its transcript with the composer, and every tab's claude terminal. */
export function SessionBody({
  column, activeKey, activeSession, isPending, activePending, activeView, viewOf, showTerminalFor, keyFor, running,
  onResumeAsync, onSetView, onOpenImage, onSessionStarted,
}: {
  column: Column
  activeKey: string
  activeSession: SessionNode | null
  /** Whether the active tab is a pending session — it has no transcript to show. */
  isPending: boolean
  /** The active pending session, whose Chat tab (when it opened in the chat) is the first-message box. */
  activePending: PendingTabInfo | null
  activeView: OpenTab['view']
  viewOf: (tab: OpenTab) => OpenTab['view']
  showTerminalFor: (tab: OpenTab) => boolean
  keyFor: (tabKey: string) => PtyId
  /** Whether the active session has a live claude pty behind it. */
  running: boolean
  onResumeAsync: (session: SessionNode) => Promise<void>
  onSetView: (key: string, view: OpenTab['view']) => void
  onOpenImage: (src: string) => void
  /** Opens a terminal main started (the login `/login` starts) as a tab. */
  onSessionStarted: (info: NewSessionInfo) => void
}): JSX.Element {
  const chatMode = useChatMode()
  const chat = useChat(activeSession?.sessionId ?? '')
  // Answers go to the chat's own session, which `/clear` may have moved on from the tab's.
  const sessionId = chat?.sessionId ?? activeSession?.sessionId ?? null
  const onDecide = useCallback((requestId: string, decision: ChatDecision) => {
    if (sessionId === null) return
    answerChatRequest(sessionId, requestId, decision)
  }, [sessionId])
  const activeId = isPending ? null : activeSession?.sessionId ?? null
  useCarryTypedInput(activeId, activeView, activeId === null ? null : keyFor(activeId), running)
  return (
    <div
      className="centre-pane"
      role="tabpanel"
      id={`session-tabpanel-${column.id}`}
      aria-labelledby={`session-tab-${column.id}-${activeKey}`}
    >
      {/* Only the active tab's transcript is mounted: it refetches and jumps to the newest
       *  message on mount anyway, so keeping the others alive would buy nothing and would
       *  multiply the live-update refetches by the number of open tabs. */}
      {!isPending && activeSession !== null && (
        <div hidden={activeView !== 'transcript'} className="pane-fill">
          <Transcript
            session={activeSession}
            visible={activeView === 'transcript'}
            onOpenImage={onOpenImage}
            chatMode={chatMode}
            chat={chat}
            onDecide={onDecide}
            terminalRunning={running}
            onShowTerminal={() => { onSetView(activeSession.sessionId, 'terminal') }}
          />
          {/* The chat box belongs to the transcript rather than the terminal: this is the
            * reading view, and being able to reply without switching to the raw terminal is
            * the whole point. What it types still goes to that terminal. */}
          {chatMode && <AsideCard sessionId={sessionId ?? activeSession.sessionId} />}
          {chatMode && <McpCard sessionId={sessionId ?? activeSession.sessionId} />}
          {running && <TerminalNoticeCard tabKey={activeSession.sessionId} onShowTerminal={() => { onSetView(activeSession.sessionId, 'terminal') }} />}
          {running && <TerminalQuestionCard tabKey={activeSession.sessionId} onShowTerminal={() => { onSetView(activeSession.sessionId, 'terminal') }} />}
          <Composer
            columnId={column.id}
            key={activeSession.sessionId}
            session={activeSession}
            ptyId={keyFor(activeSession.sessionId)}
            running={running}
            onResume={() => onResumeAsync(activeSession)}
            onShowSession={() => onSetView(activeSession.sessionId, 'terminal')}
            onOpenImage={onOpenImage}
            chatMode={chatMode}
            chat={chat}
            onSessionStarted={onSessionStarted}
          />
        </div>
      )}
      {activePending !== null && activePending.inChat && activeView === 'transcript' && (
        <PendingChat
          key={activePending.ptyId}
          info={activePending}
          onShowTerminal={() => { onSetView(activeKey, 'terminal') }}
        />
      )}
      {/* Every tab's claude terminal stays mounted, hidden, so switching tabs (or columns)
       *  never discards its scrollback — a fresh xterm starts empty and nothing replays a
       *  running pty's earlier output into it. */}
      {column.tabs.filter(showTerminalFor).map((tab) => {
        const visible = tab.key === activeKey && viewOf(tab) === 'terminal'
        return (
          // Keyed by the pty id, not the tab key: when a pending session resolves, its tab
          // is rekeyed from the pty id to the real session id, and keying off that would
          // make React tear this subtree down and build a new one — remounting xterm and
          // discarding everything printed during the pending phase. The pty id doesn't move.
          <div key={keyFor(tab.key)} hidden={!visible} className="pane-fill">
            <TerminalView
              ptyId={keyFor(tab.key)}
              testId={visible ? 'terminal-session' : `terminal-session-${tab.key}`}
              visible={visible}
              claude
            />
          </div>
        )
      })}
    </div>
  )
}
