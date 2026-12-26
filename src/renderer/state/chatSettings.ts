import { AUTO_CONTINUE_KEY, autoContinueFooter } from '@shared/autoContinue'
import { fuzzyScore } from '@shared/fuzzy'

/** What a per-chat setting may default from: the Settings it overrides. */
export interface ChatDefaults {
  hideToolCallIo: boolean
  autoContinue: boolean
  /** The agent whose own choice `autoContinue` is; absent when it is the one for all agents. */
  autoContinueFor?: string | undefined
}

/**
 * One per-chat setting. The next one is one more entry in `CHAT_SETTINGS_REGISTRY`: the "/" menu
 * lists every entry, and the store reads and writes its value by `id`.
 */
export interface ChatSetting {
  id: string
  label: string
  kind: 'toggle'
  /** The value for a chat that has made no choice, from the app-wide Settings. */
  default: (app: ChatDefaults) => boolean
  describe?: string
  /**
   * The menu's footer for a setting that may follow the app-wide one (`ownChoice` false) or be
   * this chat's own; such a setting also offers "Use default". Without it: "<label>: On — this chat only".
   */
  footer?: (value: boolean, ownChoice: boolean, app: ChatDefaults) => string
}

type ChatSettingValues = Record<string, boolean | undefined>

export function chatSettingValue(setting: ChatSetting, values: ChatSettingValues, app: ChatDefaults): boolean {
  return values[setting.id] ?? setting.default(app)
}

export function chatSettingRows(
  registry: readonly ChatSetting[],
  query: string,
  read: (setting: ChatSetting) => boolean,
): { setting: ChatSetting; value: boolean }[] {
  return registry
    .filter((setting) => fuzzyScore(query, setting.label) !== null)
    .map((setting) => ({ setting, value: read(setting) }))
}

export const SHOW_TOOL_CALLS: ChatSetting = {
  id: 'showToolCalls',
  label: 'Show tool calls',
  kind: 'toggle',
  default: (app) => !app.hideToolCallIo,
  describe: 'Shows the input and output of tool calls in this chat only',
}

export const AUTO_CONTINUE: ChatSetting = {
  id: AUTO_CONTINUE_KEY,
  label: 'Auto continue',
  kind: 'toggle',
  default: (app) => app.autoContinue,
  describe: 'Sends “continue” when a usage limit resets',
  footer: (on, ownChoice, { autoContinueFor }) => {
    if (ownChoice || autoContinueFor === undefined) return autoContinueFooter({ on, source: ownChoice ? 'chat' : 'global' })
    return on ? `Auto continue: On — all ${autoContinueFor} chats (Settings)` : `Auto continue: Off — all ${autoContinueFor} chats`
  },
}

export const CHAT_SETTINGS_REGISTRY: readonly ChatSetting[] = [SHOW_TOOL_CALLS, AUTO_CONTINUE]
