import type { Socket } from 'node:net'
import { mergeChatPush } from '@shared/chatPush'
import type { ChatPush } from '@shared/domain/chat'
import { IPC } from '@shared/ipc/contract'
import { log } from '../log/logger'
import type { ServerMessage } from './protocol'

/** A connection whose unsent bytes pass this is closed; the client reconnects. */
const MAX_QUEUED_BYTES = 32 * 1024 * 1024

/**
 * The chat updates a congested connection has not sent yet: one push per window and session, which
 * carries everything that was held for it, in the order each was first held.
 */
export class HeldChats {
  private readonly held = new Map<string, { w: number; push: ChatPush }>()

  /** Holds `message` when it is a `chatChanged`; false for any other, which is the caller's to send. */
  hold(message: ServerMessage): boolean {
    if (message.t !== 'event' || message.channel !== IPC.chatChanged.channel) return false
    const push = message.args[0] as ChatPush | undefined
    if (push === undefined) return false
    const key = `${String(message.w)}:${push.kind === 'full' ? push.state.sessionId : push.sessionId}`
    const before = this.held.get(key)
    this.held.set(key, { w: message.w, push: before === undefined ? push : mergeChatPush(before.push, push) })
    return true
  }

  /** What was held, as messages to send now; nothing is held after. */
  take(): ServerMessage[] {
    const messages = [...this.held.values()].map(({ w, push }): ServerMessage => ({ t: 'event', w, channel: IPC.chatChanged.channel, args: [push] }))
    this.held.clear()
    return messages
  }
}

export function closeIfOverfull(socket: Socket): void {
  if (socket.writableLength <= MAX_QUEUED_BYTES) return
  log.warn('remote', 'connection queued too much; closing', { bytes: socket.writableLength })
  socket.destroy()
}
