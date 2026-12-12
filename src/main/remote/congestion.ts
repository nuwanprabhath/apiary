import type { Socket } from 'node:net'
import type { ChatPush } from '@shared/domain/chat'
import { IPC } from '@shared/ipc/contract'
import { log } from '../log/logger'
import type { ServerMessage } from './protocol'

/** A connection whose unsent bytes pass this is closed; the client reconnects. */
const MAX_QUEUED_BYTES = 32 * 1024 * 1024

/** The (window, session) a `chatChanged` is for, or null for any other message. */
export function chatHoldKey(message: ServerMessage): string | null {
  if (message.t !== 'event' || message.channel !== IPC.chatChanged.channel) return null
  const push: ChatPush | undefined = message.args[0] as ChatPush | undefined
  if (push === undefined) return null
  return `${message.w}:${push.kind === 'full' ? push.state.sessionId : push.sessionId}`
}

export function closeIfOverfull(socket: Socket): void {
  if (socket.writableLength <= MAX_QUEUED_BYTES) return
  log.warn('remote', 'connection queued too much; closing', { bytes: socket.writableLength })
  socket.destroy()
}
