/** The per-chat key in library state's `chatSettings[sessionId]`: absent follows the global setting. */
export const AUTO_CONTINUE_KEY = 'autoContinue'

/** How long after a limit resets the automatic "continue" goes, so the new window is open. */
export const AUTO_CONTINUE_AFTER_RESET_MS = 2 * 60_000

/** The text an automatic continuation sends. */
export const AUTO_CONTINUE_TEXT = 'continue'

/** Where a chat's auto continue comes from: its own choice, or the global setting. */
export type AutoContinueSource = 'chat' | 'global'

export interface AutoContinueValue {
  on: boolean
  source: AutoContinueSource
}

/** The chat's own choice wins; with none, the global setting decides. */
export function autoContinueOf(perChat: boolean | undefined, global: boolean): AutoContinueValue {
  return perChat === undefined ? { on: global, source: 'global' } : { on: perChat, source: 'chat' }
}

/** The chat settings menu's footer line for auto continue. */
export function autoContinueFooter(value: AutoContinueValue): string {
  const state = value.on ? 'On' : 'Off'
  const where = value.source === 'chat' ? 'this chat only' : 'all chats'
  return `Auto continue: ${state} — ${where}${value.on && value.source === 'global' ? ' (Settings)' : ''}`
}
