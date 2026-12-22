import { neutraliseFromRegent } from '@shared/domain/chat'
import type { ChatService } from '../../chat/chatService'
import { windowLifetimeWatcher } from '../../windows/windowAttachments'
import type { Handlers, Listeners } from '../registrar'

/** What the chat handlers call of `ChatService`, so a test hands them a typed fake. */
export type ChatHandlerService = Pick<ChatService,
  'answerElicitation' | 'answerAside' | 'attach' | 'detach' | 'detachWindow' | 'interrupt' | 'mcp' | 'reload' | 'respond' | 'send' | 'sendNow'
  | 'setEffort' | 'setModel' | 'setPermissionMode' | 'start' | 'state' | 'stop' | 'stopTask' | 'terminalBusy'>

export interface ChatDeps {
  chat: ChatHandlerService
}

type HandledKeys = 'chatState' | 'chatStart' | 'chatSend' | 'chatAside' | 'chatSendNow' | 'chatInterrupt' | 'chatRespond' | 'chatElicitationAnswer'
  | 'chatSetPermissionMode' | 'chatSetModel' | 'chatSetEffort' | 'chatStop' | 'chatStopTask' | 'sessionReload' | 'terminalBusy' | 'chatMcp'
type ListenedKeys = 'chatAttach' | 'chatDetach'

/** Chat mode (`main/chat/`). Every argument has already passed the contract's guards. */
export function chatHandlers(deps: ChatDeps): {
  handlers: Pick<Handlers, HandledKeys>
  listeners: Pick<Listeners, ListenedKeys>
} {
  const { chat } = deps
  /** A closed or reloaded window shows nothing any more; its renderer re-attaches as panes mount. */
  const watchLifetime = windowLifetimeWatcher((id) => { chat.detachWindow(id) })
  return {
    handlers: {
      chatState: (_e, sessionId) => chat.state(sessionId),
      chatStart: (_e, sessionId, opts) => chat.start(sessionId, { ...opts, person: true }),
      chatSend: (_e, sessionId, text) => { chat.send(sessionId, neutraliseFromRegent(text)) },
      chatAside: (_e, sessionId, question, earlier) => chat.answerAside(sessionId, question, earlier),
      chatInterrupt: (_e, sessionId) => { chat.interrupt(sessionId) },
      chatSendNow: (_e, sessionId, queuedId) => { chat.sendNow(sessionId, queuedId) },
      chatRespond: (_e, sessionId, requestId, decision) => { chat.respond(sessionId, requestId, decision) },
      chatElicitationAnswer: (_e, sessionId, requestId, answer) => { chat.answerElicitation(sessionId, requestId, answer) },
      chatSetPermissionMode: (_e, sessionId, mode) => { chat.setPermissionMode(sessionId, mode) },
      chatSetModel: (_e, sessionId, model) => { chat.setModel(sessionId, model) },
      chatSetEffort: (_e, sessionId, effort) => { chat.setEffort(sessionId, effort) },
      chatStop: (_e, sessionId) => chat.stop(sessionId),
      chatStopTask: (_e, sessionId, taskId) => chat.stopTask(sessionId, taskId),
      sessionReload: (_e, sessionId, ptyId) => chat.reload(sessionId, ptyId),
      terminalBusy: (_e, sessionId) => chat.terminalBusy(sessionId),
      chatMcp: (_e, sessionId, request) => chat.mcp(sessionId, request),
    },
    listeners: {
      chatAttach: (e, sessionId) => {
        watchLifetime(e.sender)
        chat.attach(e.sender.id, sessionId)
      },
      chatDetach: (e, sessionId) => { chat.detach(e.sender.id, sessionId) },
    },
  }
}
