import { type JSX, use } from 'react'
import type { ChatState, QueuedMessage } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { sendChatNow } from '../../state/chatStore'
import { useCapabilities } from '../../state/providersStore'
import { requestSend } from '../../state/sendRequests'
import { AgentContext, TextBlock, useAgentName } from '../../ui/message/MessageRow'
import { MessageTime } from '../../ui/MessageTime'

function SendNow({ sessionId, queuedId }: { sessionId: SessionId; queuedId: string }): JSX.Element | null {
  const agent = useAgentName()
  // Where a message sent mid-turn joins that turn, there is nothing to send sooner.
  if (useCapabilities(use(AgentContext).provider).chat?.sendNow !== true) return null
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

const LEFT_TEXT: Record<NonNullable<QueuedMessage['left']>, string> = {
  unsent: 'Not sent. It goes with your next message',
  unsure: 'May not have been read',
}

function queuedLabel(message: QueuedMessage): string {
  if ('inTerminal' in message) return 'Queued in the terminal'
  return message.left === undefined ? 'Queued' : LEFT_TEXT[message.left]
}

/** A message the conversation does not show yet, and what became of it. */
export function QueuedRow({ message, sessionId, chat, onOpenImage }: {
  message: QueuedMessage
  /** The session the pane shows, whose message box sends again. */
  sessionId: SessionId
  chat: ChatState | null
  onOpenImage: (src: string) => void
}): JSX.Element {
  const { left } = message
  return (
    <>
      <MessageTime ms={message.sentAt} />
      <div className="chat-user chat-queued" data-testid="chat-queued" data-left={left}>
        <div className="chat-queued-content">
          <TextBlock text={message.text} onOpenImage={onOpenImage} />
        </div>
        <div className="chat-queued-actions">
          <span className="chat-queued-label">{queuedLabel(message)}</span>
          {left === undefined && chat !== null && !('inTerminal' in message) && <SendNow sessionId={chat.sessionId} queuedId={message.id} />}
          {left === 'unsure' && (
            <button className="chat-queued-send-btn" data-testid="chat-queued-send-again" onClick={() => { requestSend(sessionId, message.text) }}>
              Send again
            </button>
          )}
        </div>
      </div>
    </>
  )
}
