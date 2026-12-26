import type { JSX } from 'react'
import type { ChatState, ChatStopReason } from '@shared/domain/chat'
import { useAgentName } from '../../ui/message/MessageRow'

const SENTENCES: Record<Exclude<ChatStopReason, 'done' | 'failed'>, (agent: string) => string> = {
  denied: (agent) => `${agent} stopped because you denied the command`,
  interrupted: (agent) => `You stopped ${agent}`,
  quota: () => 'The usage limit is reached',
  length: () => 'The answer was cut off at its length limit',
  refused: (agent) => `${agent} refused to answer`,
}

/** Why the latest turn stopped short, under it: an agent that says nothing must not look like it answered nothing. */
export function TurnEnding({ ended }: { ended: NonNullable<ChatState['ended']> }): JSX.Element | null {
  const agent = useAgentName()
  if (ended.reason === 'done') return null
  const text = ended.reason === 'failed'
    ? `${agent} could not finish${ended.error === null ? '' : `: ${ended.error}`}`
    : SENTENCES[ended.reason](agent)
  return <div className="chat-interrupted" data-testid="chat-turn-ending" role="status">{text}</div>
}
