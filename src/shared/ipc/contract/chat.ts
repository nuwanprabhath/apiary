/**
 * The IPC channels of chat mode (`main/chat/`).
 */
import { invoke, send, event } from '../define'
import { isMcpRequest, type McpAnswer, type McpRequest } from '../../domain/mcp'
import { str, nullable, arr, tuple } from '../guards'
import type { PtyId, SessionId } from '../../domain/ids'
import {
  isBackgroundTaskId, isChatElicitationAnswer, type ChatDecision, type ChatElicitationAnswer, type ChatEffort,
  type ChatLifecycle, type ChatPush, type ChatModel, type ChatPermissionMode, type ChatState, type TerminalBusy,
  type AsideTurn,
} from '../../domain/chat'
import {
  sessionIdArg, ptyIdArg, chatStartOptions, chatDecisionArg, chatModelArg, chatModeArg, chatEffortArg, isAsideTurn,
  type ChatStartOptions,
} from '../argGuards'

export const CHAT_IPC = {
  // Chat mode (main/chat/): a session driven over stream-json, as the VS Code extension does.
  chatState: invoke<[sessionId: SessionId], ChatState | null>('apiary:chat-state', tuple(sessionIdArg)),
  chatStart: invoke<[sessionId: SessionId, opts: ChatStartOptions], ChatState>(
    'apiary:chat-start', tuple(sessionIdArg, chatStartOptions),
  ),
  chatSend: invoke<[sessionId: SessionId, text: string], void>('apiary:chat-send', tuple(sessionIdArg, str)),
  /** A side question (`/btw`) about the session's conversation, answered apart from it: Claude's answer. */
  chatAside: invoke<[sessionId: SessionId, question: string, earlier: AsideTurn[]], string>('apiary:chat-aside', tuple(sessionIdArg, str, arr(isAsideTurn))),
  chatInterrupt: invoke<[sessionId: SessionId], void>('apiary:chat-interrupt', tuple(sessionIdArg)),
  chatSendNow: invoke<[sessionId: SessionId, queuedId: string], void>('apiary:chat-send-now', tuple(sessionIdArg, str)),
  chatRespond: invoke<[sessionId: SessionId, requestId: string, decision: ChatDecision], void>(
    'apiary:chat-respond', tuple(sessionIdArg, str, chatDecisionArg),
  ),
  /** Answers an MCP server's form (`ChatState.elicitations`); an id that is not waiting is ignored. */
  chatElicitationAnswer: invoke<[sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer], void>(
    'apiary:chat-elicitation-answer', tuple(sessionIdArg, str, isChatElicitationAnswer),
  ),
  chatSetPermissionMode: invoke<[sessionId: SessionId, mode: ChatPermissionMode], void>('apiary:chat-set-permission-mode', tuple(sessionIdArg, chatModeArg)),
  chatSetModel: invoke<[sessionId: SessionId, model: ChatModel], void>('apiary:chat-set-model', tuple(sessionIdArg, chatModelArg)),
  chatSetEffort: invoke<[sessionId: SessionId, effort: ChatEffort], void>('apiary:chat-set-effort', tuple(sessionIdArg, chatEffortArg)),
  chatStop: invoke<[sessionId: SessionId], void>('apiary:chat-stop', tuple(sessionIdArg)),
  /** Stops one of the running chat's background tasks (claude's `stop_task`); rejects with claude's reason. */
  chatStopTask: invoke<[sessionId: SessionId, taskId: string], void>('apiary:chat-stop-task', tuple(sessionIdArg, isBackgroundTaskId)),
  /** The MCP card (`/mcp`): does what it asks of the running chat, and answers with the servers after it. */
  chatMcp: invoke<[sessionId: SessionId, request: McpRequest], McpAnswer>('apiary:chat-mcp', tuple(sessionIdArg, isMcpRequest)),
  /** Starts the session's claude again (chat or terminal) so it loads new settings and MCP servers; what was reloaded. */
  sessionReload: invoke<[sessionId: SessionId, ptyId: PtyId | null], 'chat' | 'terminal' | 'none'>(
    'apiary:session-reload', tuple(sessionIdArg, nullable(ptyIdArg)),
  ),
  /** Whether the session's terminal claude is mid-turn or has background tasks still running —
   *  when it is, the chat sends into that terminal rather than stopping it to take over. */
  terminalBusy: invoke<[sessionId: SessionId], TerminalBusy>('apiary:terminal-busy', tuple(sessionIdArg)),
  /** The sending window shows this session's chat: `chatChanged` for it (and for the session it
   *  was moved from by `/clear`) goes to attached windows only, the first one to it whole. Sent
   *  before `chatState`, so no update falls between the two; sent again by a window whose copy fell
   *  behind, for the whole state next. */
  chatAttach: send<[sessionId: SessionId]>('apiary:chat-attach', tuple(sessionIdArg)),
  chatDetach: send<[sessionId: SessionId]>('apiary:chat-detach', tuple(sessionIdArg)),
  chatChanged: event<[push: ChatPush]>('apiary:chat-changed'),
  /** A chat started, moved onto a new session, or ended — to every window, shown or not. */
  chatLifecycle: event<[change: ChatLifecycle]>('apiary:chat-lifecycle'),
} as const
