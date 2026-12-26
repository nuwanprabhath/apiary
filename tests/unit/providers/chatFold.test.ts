import { describe, expect, it } from 'vitest'
import { foldChatEvent } from '@shared/chatFold'
import type { ChatElicitation, ChatPermissionRequest, ChatState } from '@shared/domain/chat'
import { emptyChatState } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { asSessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

/** Frozen, so a fold that writes into its input throws. */
function state(over: Partial<ChatState> = {}): ChatState {
  return deepFreeze({ ...emptyChatState(asSessionId('s'), 'antigravity'), ...over })
}
const fold = (s: ChatState, event: NormalizedChatEvent): ChatState => foldChatEvent(s, deepFreeze(event))

const message = (uuid: string, text: string, role: TranscriptMessage['role'] = 'assistant'): TranscriptMessage => ({
  uuid, role, timestampMs: 1, isSidechain: false, blocks: [{ type: 'text', text }],
})
const permission: ChatPermissionRequest = { requestId: 'p1', toolName: 'run', description: '', input: {}, canAlwaysAllow: false }
const form: ChatElicitation = { requestId: 'f1', serverName: 'srv', message: 'm', fields: [] }
const streaming = { text: 'a', thinking: false, thinkingSince: null, thinkingTokens: null }

/** A turn with everything open. */
const busy = (): ChatState => state({
  status: 'busy', turnStartedAt: 1000, streaming, permissions: [permission], elicitations: [form], quietSince: 5,
})

describe('emptyChatState', () => {
  it('is Claude unless told otherwise, heard and not ended', () => {
    expect(emptyChatState(asSessionId('s'))).toMatchObject({ provider: 'claude', quietSince: null, ended: null })
    expect(state().provider).toBe('antigravity')
  })
})

describe('foldChatEvent', () => {
  it('ready: starting becomes idle, and anything else stays', () => {
    expect(fold(state(), { type: 'ready' }).status).toBe('idle')
    const running = busy()
    expect(fold(running, { type: 'ready' })).toBe(running)
  })

  it('options: sets only the fields present', () => {
    const before = state({ model: 'old', effort: 'low', permissionMode: 'plan' })
    const after = fold(before, { type: 'options', model: 'new' })
    expect(after).toMatchObject({ model: 'new', effort: 'low', permissionMode: 'plan', models: null })
    const models = [{ value: 'm', displayName: 'M', description: '', efforts: [] }]
    const listed = fold(after, { type: 'options', models, effort: null, permissionMode: 'auto' })
    expect(listed).toMatchObject({ model: 'new', models, effort: null, permissionMode: 'auto' })
    expect(fold(listed, { type: 'options', models: structuredClone(models), effort: null })).toBe(listed)
    expect(fold(listed, { type: 'options' })).toBe(listed)
  })

  it('commands: replaces the list', () => {
    const commands = [{ name: 'x', description: 'd', argumentHint: '' }]
    const after = fold(state(), { type: 'commands', commands })
    expect(after.commands).toEqual(commands)
    expect(fold(after, { type: 'commands', commands: structuredClone(commands) })).toBe(after)
  })

  it('queued and taken: add to and remove from the queue', () => {
    const queued = { id: 'q', text: 'hi', sentAt: 1 }
    const after = fold(state(), { type: 'queued', message: queued })
    expect(after.queued).toEqual([queued])
    expect(fold(after, { type: 'queued', message: { ...queued } })).toBe(after)
    expect(fold(after, { type: 'queued', message: { ...queued, text: 'yo' } }).queued).toEqual([{ ...queued, text: 'yo' }])
    expect(fold(after, { type: 'taken', queuedId: 'q' }).queued).toEqual([])
    expect(fold(after, { type: 'taken', queuedId: 'other' })).toBe(after)
  })

  it('turn-started: busy, and the marks of the last turn are cleared', () => {
    const before = state({ status: 'idle', error: 'e', ended: { reason: 'failed', error: 'e' }, promptSuggestion: 'p' })
    const after = fold(before, { type: 'turn-started', at: 7 })
    expect(after).toMatchObject({ status: 'busy', turnStartedAt: 7, error: null, ended: null, promptSuggestion: null })
    expect(fold(after, { type: 'turn-started', at: 7 })).toBe(after)
  })

  it('quiet: sets and clears quietSince', () => {
    const after = fold(state(), { type: 'quiet', since: 9 })
    expect(after.quietSince).toBe(9)
    expect(fold(after, { type: 'quiet', since: 9 })).toBe(after)
    expect(fold(after, { type: 'quiet', since: null }).quietSince).toBeNull()
  })

  it('text-delta: appends and ends thinking', () => {
    const first = fold(state(), { type: 'text-delta', text: 'He' })
    expect(first.streaming).toEqual({ text: 'He', thinking: false, thinkingSince: null, thinkingTokens: null })
    const thinking = state({ streaming: { text: 'He', thinking: true, thinkingSince: 3, thinkingTokens: null } })
    expect(fold(thinking, { type: 'text-delta', text: 'y' }).streaming).toEqual({ text: 'Hey', thinking: false, thinkingSince: 3, thinkingTokens: null })
    expect(fold(first, { type: 'text-delta', text: '' })).toBe(first)
    const none = state()
    expect(fold(none, { type: 'text-delta', text: '' })).toBe(none)
  })

  it('thinking-delta: marks thinking and keeps the first start', () => {
    const first = fold(state(), { type: 'thinking-delta', at: 3 })
    expect(first.streaming).toEqual({ text: '', thinking: true, thinkingSince: 3, thinkingTokens: null })
    expect(fold(first, { type: 'thinking-delta', at: 8 })).toBe(first)
  })

  it('message: appends or replaces by uuid, and an assistant one clears the streaming reply', () => {
    const before = state({ streaming })
    const user = fold(before, { type: 'message', message: message('u', 'q', 'user') })
    expect(user.live.map((m) => m.uuid)).toEqual(['u'])
    expect(user.streaming).toBe(before.streaming)
    const answered = fold(user, { type: 'message', message: message('a', 'one') })
    expect(answered.streaming).toBeNull()
    const replaced = fold(answered, { type: 'message', message: message('a', 'two') })
    expect(replaced.live).toEqual([message('u', 'q', 'user'), message('a', 'two')])
    expect(fold(replaced, { type: 'message', message: message('a', 'two') })).toBe(replaced)
  })

  it('permission-asked and permission-closed: by requestId', () => {
    const asked = fold(state(), { type: 'permission-asked', request: permission })
    expect(asked.permissions).toEqual([permission])
    expect(fold(asked, { type: 'permission-asked', request: { ...permission } })).toBe(asked)
    expect(fold(asked, { type: 'permission-closed', requestId: 'p1' }).permissions).toEqual([])
    expect(fold(asked, { type: 'permission-closed', requestId: 'no' })).toBe(asked)
  })

  it('form-asked and form-closed: by requestId', () => {
    const asked = fold(state(), { type: 'form-asked', form })
    expect(asked.elicitations).toEqual([form])
    expect(fold(asked, { type: 'form-asked', form: structuredClone(form) })).toBe(asked)
    expect(fold(asked, { type: 'form-closed', requestId: 'f1' }).elicitations).toEqual([])
    expect(fold(asked, { type: 'form-closed', requestId: 'no' })).toBe(asked)
  })

  it('context: used and window', () => {
    const after = fold(state(), { type: 'context', used: 10, window: 100 })
    expect(after).toMatchObject({ contextUsed: 10, contextWindow: 100 })
    expect(fold(after, { type: 'context', used: 10, window: 100 })).toBe(after)
  })

  it('turn-ended: idle, everything open closed, the turn timed and the reason kept', () => {
    const event: NormalizedChatEvent = { type: 'turn-ended', at: 4000, reason: 'quota', error: 'limit' }
    const after = fold(busy(), event)
    expect(after).toMatchObject({
      status: 'idle', streaming: null, turnStartedAt: null, permissions: [], elicitations: [], quietSince: null,
      lastTurn: { durationMs: 3000, endedAt: 4000 }, ended: { reason: 'quota', error: 'limit' },
    })
    expect(fold(after, event)).toBe(after)
  })

  it('exited: the error, and everything open closed', () => {
    const after = fold(busy(), { type: 'exited', error: 'boom' })
    expect(after).toMatchObject({
      status: 'exited', error: 'boom', streaming: null, turnStartedAt: null, permissions: [], elicitations: [], quietSince: null,
    })
    expect(fold(after, { type: 'exited', error: 'boom' })).toBe(after)
  })

  it('never raises seq, which is for the engine to do', () => {
    expect(fold(state({ seq: 4 }), { type: 'ready' }).seq).toBe(4)
  })
})
