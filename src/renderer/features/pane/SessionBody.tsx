import type { ProviderId, PtyId, SessionProvider } from '@shared/domain/ids'
import { UNKNOWN_AGENT_TEXT } from '@shared/domain/provider'
import { type JSX, useCallback, useEffect, useMemo, useRef } from 'react'
import { surface } from '../../state/policy'
import { startSessionInProject } from '../../state/sessions'
import { treeStore } from '../../state/treeStore'
import { AgentContext, type AgentPane } from '../../ui/message/MessageRow'
import type { ChatDecision, ChatState } from '@shared/domain/chat'
import { agentText } from '@shared/providers'
import { useEffective } from '../../state/agentSettings'
import { useCapabilities, useOffAgent } from '../../state/providersStore'
import { useChat, answerChatRequest } from '../../state/chatStore'
import { endSurfaceAsk, useSurfaceAsked } from '../../state/surfaceAsk'
import type { NewSessionInfo, SessionNode } from '@shared/types'
import type { Column, OpenTab } from '../../state/columns'
import { Transcript, Composer } from '../transcript'
import { TerminalView } from '../terminal'
import { AsideCard, McpCard, TerminalNoticeCard, TerminalQuestionCard } from '../chat'
import { OffAgentNote } from './OffAgentNote'
import { PendingChat } from './PendingChat'
import { useCarryTypedInput } from './useCarryTypedInput'
import { tabProvider, type PendingTabInfo } from './paneTypes'
import { useWorkspaceSelector } from '../workspace'

/** Whose conversation the pane shows: the chat's agent once it runs, else the session's. */
function useAgentPane(session: SessionNode | null, chatProvider: ProviderId | null, onSessionStarted: (info: NewSessionInfo) => void): AgentPane {
  const provider = chatProvider ?? session?.provider ?? 'claude'
  const cwd = session?.cwd ?? null
  const from = session?.continuedFrom ?? null
  const previous = from === null ? null : treeStore.findSessionById(from)?.provider ?? null
  const handoverFrom = from === null ? null : previous === null ? 'the previous chat' : agentText(previous).label
  const latest = useRef(onSessionStarted)
  useEffect(() => { latest.current = onSessionStarted })
  const continueInNew = useCallback((): void => {
    if (cwd === null || provider === 'unknown') return
    surface(startSessionInProject(cwd, { provider, surface: 'chat' }).then((info) => { latest.current(info) }), 'Could not start a new session')
  }, [cwd, provider])
  return useMemo(() => ({ provider, handoverFrom, continueInNew }), [provider, handoverFrom, continueInNew])
}

/**
 * Whether the pane draws the session as a chat. Whatever the setting says, a live chat is drawn:
 * it asks for permission nowhere else. So is one that failed, which says why only there, until
 * the session goes on in a terminal.
 */
function useShowsChat(provider: SessionProvider, chat: ChatState | null, running: boolean): boolean {
  const setting = useEffective(provider, 'openAs') === 'chat'
  if (setting || chat === null) return setting
  return chat.status !== 'exited' || (chat.error !== null && !running)
}

/** A tab's agent terminal; Ctrl+Z asks first only where the tab's agent would be suspended by it. */
function AgentTerminal({ tabKey, ptyId, testId, visible }: { tabKey: string; ptyId: PtyId; testId: string; visible: boolean }): JSX.Element {
  const provider = useWorkspaceSelector((s) => tabProvider(s, tabKey))
  const asked = useSurfaceAsked(tabKey, 'terminal')
  const taken = useCallback(() => { endSurfaceAsk(tabKey) }, [tabKey])
  return (
    <TerminalView
      ptyId={ptyId}
      testId={testId}
      visible={visible}
      onAsked={asked ? taken : null}
      suspendGuard={useCapabilities(provider).terminal?.suspendGuard === true}
    />
  )
}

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
  const chat = useChat(activeSession?.sessionId ?? '')
  // Answers go to the chat's own session, which `/clear` may have moved on from the tab's.
  const sessionId = chat?.sessionId ?? activeSession?.sessionId ?? null
  const onDecide = useCallback((requestId: string, decision: ChatDecision) => {
    if (sessionId === null) return
    answerChatRequest(sessionId, requestId, decision)
  }, [sessionId])
  const activeId = isPending ? null : activeSession?.sessionId ?? null
  const pane = useAgentPane(activeSession, chat?.provider ?? null, onSessionStarted)
  const chatMode = useShowsChat(pane.provider, chat, running)
  const off = useOffAgent(pane.provider)
  const readsInput = useCapabilities(pane.provider).terminal?.readsTypedInput === true
  useCarryTypedInput(activeId, activeView, activeId === null || !readsInput ? null : keyFor(activeId), running)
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
        <AgentContext value={pane}>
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
          {pane.provider === 'unknown' ? (
            <p className="empty" data-testid="unknown-agent-note">{UNKNOWN_AGENT_TEXT}</p>
          ) : off !== null && !running && chat?.status !== 'busy' ? (
            <OffAgentNote agent={off} sessionId={activeSession.sessionId} />
          ) : (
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
          )}
        </div>
        </AgentContext>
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
            <AgentTerminal
              tabKey={tab.key}
              ptyId={keyFor(tab.key)}
              testId={visible ? 'terminal-session' : `terminal-session-${tab.key}`}
              visible={visible}
            />
          </div>
        )
      })}
    </div>
  )
}
