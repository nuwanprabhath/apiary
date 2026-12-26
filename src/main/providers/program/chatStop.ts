/** A chat that stopped for a reason its state names by code. */
import type { ChatErrorCode } from '@shared/domain/chat'

export class ChatStopError extends Error {
  constructor(readonly code: ChatErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ChatStopError'
  }
}
