import { createLocalStore } from './createLocalStore'

/**
 * A message something other than the message box asks to send to a session (a "Following" row's
 * "Send the new version"). The composer sends it through its own send, so it goes where a typed
 * message would: the chat, the busy terminal, or the session resumed first. `seq` makes the same
 * text asked twice a new request.
 */
const requested = createLocalStore<{ sessionId: string; text: string; seq: number } | null>(null)

export function requestSend(sessionId: string, text: string): void {
  requested.set((r) => ({ sessionId, text, seq: (r?.seq ?? 0) + 1 }))
}

export function useSendRequest(sessionId: string): { text: string; seq: number } | null {
  return requested.useStore((r) => (r?.sessionId === sessionId ? r : null))
}
