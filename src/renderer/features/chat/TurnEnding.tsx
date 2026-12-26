import type { JSX } from 'react'
import type { ChatState, ChatStopReason } from '@shared/domain/chat'
import { formatMessageTime } from '@shared/time'
import { useAgentName } from '../../ui/message/MessageRow'

const SENTENCES: Record<Exclude<ChatStopReason, 'done' | 'failed'>, (agent: string, resetsAtMs: number | null) => string> = {
  denied: (agent) => `${agent} stopped because you denied the command`,
  interrupted: (agent) => `You stopped ${agent}`,
  quota: (_agent, resetsAtMs) => `The usage limit is reached${resetsAtMs === null ? '' : ` until ${formatMessageTime(resetsAtMs)}`}`,
  length: () => 'The answer was cut off at its length limit',
  refused: (agent) => `${agent} refused to answer`,
}

/** Why the latest turn stopped short, under it: an agent that says nothing must not look like it answered nothing.
 *  `reasonShown`: the agent's own last words give the reason. */
export function TurnEnding({ ended, reasonShown }: { ended: NonNullable<ChatState['ended']>; reasonShown: boolean }): JSX.Element | null {
  const agent = useAgentName()
  if (ended.reason === 'done') return null
  const text = ended.reason === 'failed'
    ? `${agent} could not finish${ended.error === null || reasonShown ? '' : `: ${ended.error}`}`
    : SENTENCES[ended.reason](agent, ended.resetsAtMs)
  return <div className="chat-interrupted" data-testid="chat-turn-ending" role="status">{text}</div>
}
