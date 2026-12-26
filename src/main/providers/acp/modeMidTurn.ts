/** What the chat says of a mode chosen during a turn that ends in the one it began in. */
import { CHAT_PERMISSION_MODE_LABELS, type ChatPermissionMode } from '@shared/domain/chat'

export const startsAfterTurn = (mode: ChatPermissionMode): string =>
  `“${CHAT_PERMISSION_MODE_LABELS[mode]}” starts when this reply has ended. ${mode === 'auto'
    ? 'Until then files are read without asking, and you are still asked about the rest.'
    : 'Until then the agent may go on as before. Press Stop to end the reply now.'}`
