import type { ChatState } from './domain/chat'
import type { FoldChatEvent, NormalizedChatEvent } from './domain/chatEvents'
import { isRecord } from './guards'
import { shownRequest } from './permissionOptions'
import { clip, squash } from './text'

const MAX_RETRY_REASON = 80

/** Equality of the plain data a chat state holds: an equal value sent again is no change. */
function equalData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equalData(v, b[i]))
  if (!isRecord(a) || !isRecord(b) || Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => equalData(a[k], b[k]))
}

/** `state` with `changes`, keeping the old object of every field that is equal, and `state` itself when all are. */
function patch(state: ChatState, changes: Partial<ChatState>): ChatState {
  const changed = Object.entries(changes).filter(([key, value]) => !equalData(state[key as keyof ChatState], value))
  return changed.length === 0 ? state : { ...state, ...Object.fromEntries(changed) }
}

/** `list` with `item` in place of the one with the same key, or after the rest. */
function upsert<T>(list: readonly T[], item: T, key: (v: T) => string): T[] {
  const at = list.findIndex((v) => key(v) === key(item))
  return at === -1 ? [...list, item] : list.map((v, i) => (i === at ? item : v))
}

/** What a turn holds open, all closed. */
const TURN_CLOSED: Partial<ChatState> = { streaming: null, turnStartedAt: null, permissions: [], elicitations: [], quietSince: null, retry: null }

const NOTHING_STREAMED: NonNullable<ChatState['streaming']> = { text: '', thinking: false, thinkingSince: null, thinkingTokens: null }

function changesOf(state: ChatState, event: NormalizedChatEvent): Partial<ChatState> {
  switch (event.type) {
    case 'ready':
      return state.status === 'starting' ? { status: 'idle' } : {}
    case 'options': {
      const { model, models, effort, permissionMode } = event
      return {
        ...(model !== undefined && { model }),
        ...(models !== undefined && { models: [...models] }),
        ...(effort !== undefined && { effort }),
        ...(permissionMode !== undefined && { permissionMode }),
      }
    }
    case 'commands':
      return { commands: [...event.commands] }
    case 'queued':
      return { queued: upsert(state.queued, event.message, (q) => q.id) }
    case 'taken':
      return { queued: state.queued.filter((q) => q.id !== event.queuedId) }
    case 'turn-started':
      return { status: 'busy', turnStartedAt: event.at, error: null, errorCode: null, ended: null, promptSuggestion: null }
    case 'quiet':
      return { quietSince: event.since }
    case 'retrying':
      return { retry: event.retry === null ? null : { ...event.retry, reason: clip(squash(event.retry.reason), MAX_RETRY_REASON) } }
    case 'text-delta': {
      const streaming = state.streaming ?? NOTHING_STREAMED
      if (event.text === '' && !streaming.thinking) return {}
      return { streaming: { ...streaming, text: streaming.text + event.text, thinking: false } }
    }
    case 'thinking-delta': {
      const streaming = state.streaming ?? NOTHING_STREAMED
      return { streaming: { ...streaming, thinking: true, thinkingSince: streaming.thinkingSince ?? event.at, thinkingTokens: null } }
    }
    case 'message':
      return {
        live: upsert(state.live, event.message, (m) => m.uuid),
        ...(event.message.role === 'assistant' && { streaming: null }),
      }
    case 'permission-asked':
      return { permissions: upsert(state.permissions, shownRequest(event.request), (p) => p.requestId) }
    case 'permission-closed':
      return { permissions: state.permissions.filter((p) => p.requestId !== event.requestId) }
    case 'form-asked':
      return { elicitations: upsert(state.elicitations, event.form, (f) => f.requestId) }
    case 'form-closed':
      return { elicitations: state.elicitations.filter((f) => f.requestId !== event.requestId) }
    case 'context':
      return { contextUsed: event.used, contextWindow: event.window }
    case 'turn-ended':
      return {
        ...TURN_CLOSED,
        permissions: state.permissions.filter((p) => event.stillOpen?.includes(p.requestId) === true),
        elicitations: state.elicitations.filter((f) => event.stillOpen?.includes(f.requestId) === true),
        status: 'idle',
        ...(state.turnStartedAt !== null && { lastTurn: { durationMs: event.at - state.turnStartedAt, endedAt: event.at } }),
        ended: { reason: event.reason, error: event.error, resetsAtMs: event.resetsAtMs },
      }
    case 'exited':
      // `queued` is what the engine still holds; what it hands to the program it says is `taken` first.
      return { ...TURN_CLOSED, status: 'exited', error: event.error, errorCode: event.code ?? null, queued: state.queued.map((q) => ({ ...q, left: 'unsent' })) }
  }
}

/** The chat state after `event`, for an engine that speaks `NormalizedChatEvent`. */
export const foldChatEvent: FoldChatEvent = (state, event) => patch(state, changesOf(state, event))
