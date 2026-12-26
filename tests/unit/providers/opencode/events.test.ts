import { beforeEach, describe, expect, it } from 'vitest'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { OpenCodeUpdates } from '../../../../src/main/providers/opencode/events'

const SESSION = 'ses_1'
const CHILD = { _meta: { 'opencode/child-session': { id: 'ses_child', parentID: SESSION, depth: 1, title: 'Look around' } } }
let updates: OpenCodeUpdates
let made: number

function start(replay = false): void {
  made = 0
  updates = new OpenCodeUpdates({ nativeId: () => SESSION, replay, newId: () => { made += 1; return `new-${String(made)}` }, now: () => 5 })
}
beforeEach(() => { start() })

const hear = (...sent: Record<string, unknown>[]): NormalizedChatEvent[] => sent.flatMap((update) => updates.hear({ sessionId: SESSION, update }))
const chunk = (sessionUpdate: string, messageId: string, text: string, more = {}) => ({ sessionUpdate, messageId, content: { type: 'text', text }, ...more })
const says = (text: string, messageId = 'msg_2') => chunk('agent_message_chunk', messageId, text)
const messages = (events: readonly NormalizedChatEvent[]) => events.flatMap((e) => (e.type === 'message' ? [e.message] : []))
const blocks = (events: readonly NormalizedChatEvent[]) => messages(events).flatMap((m) => m.blocks)

const ANNOUNCED = { sessionUpdate: 'tool_call', toolCallId: 'call_1', name: 'shell', title: 'shell', kind: 'execute', status: 'pending', locations: [], rawInput: {} }
const RUNNING = { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'in_progress', kind: 'execute', title: 'npm test', locations: [], rawInput: { command: 'npm test' } }
const DONE = { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'PASS' } }], rawOutput: { metadata: {} } }

describe('what OpenCode says', () => {
  it('streams, and is whole at the next message or the end of the turn', () => {
    expect(hear(says('Run'), says('ning'))).toEqual([{ type: 'text-delta', text: 'Run' }, { type: 'text-delta', text: 'ning' }])
    expect(blocks(hear(says('Next', 'msg_3')))).toEqual([{ type: 'text', text: 'Running' }])
    expect(blocks(updates.flush())).toEqual([{ type: 'text', text: 'Next' }])
    expect(updates.flush()).toEqual([])
  })

  it('keeps a thought with the words that follow it', () => {
    expect(hear(chunk('agent_thought_chunk', 'msg_2:reasoning:0', 'Plan'), chunk('agent_thought_chunk', 'msg_2:reasoning:1', 'More'))).toEqual([{ type: 'thinking-delta', at: 5 }, { type: 'thinking-delta', at: 5 }])
    hear(says('Words'))
    const thinking = hear(chunk('agent_thought_chunk', 'msg_3:reasoning:0', 'Again'))
    expect(blocks(thinking)).toEqual([{ type: 'thinking', text: 'Plan\n\nMore' }, { type: 'text', text: 'Words' }])
    expect(blocks(updates.flush())).toEqual([{ type: 'thinking', text: 'Again' }])
  })

  it('names what is not text rather than dropping it', () => {
    hear({ sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { type: 'image', data: 'x' } })
    expect(blocks(updates.flush())).toEqual([{ type: 'text', text: '[image]' }])
  })

  it('a load has the words of the person too, and no times', () => {
    start(true)
    const loaded = [...hear(chunk('user_message_chunk', 'msg_1', 'Run tests'), says('Done')), ...updates.flush()]
    expect(messages(loaded).map((m) => [m.role, m.timestampMs, m.blocks])).toEqual([['user', null, [{ type: 'text', text: 'Run tests' }]], ['assistant', null, [{ type: 'text', text: 'Done' }]]])
    expect(loaded.every((e) => e.type === 'message')).toBe(true)
  })

  it('does not repeat what the person has just typed', () => {
    expect(hear(chunk('user_message_chunk', 'msg_1', 'Run tests'))).toEqual([])
    expect(updates.flush()).toEqual([])
  })
})

describe('a tool call', () => {
  it('is one row, filled in once its input is known, then its result', () => {
    hear(says('I will test'))
    const first = hear(ANNOUNCED)
    expect(blocks(first)).toEqual([{ type: 'text', text: 'I will test' }, { type: 'tool_use', id: 'call_1', name: 'Bash', input: {} }])
    expect(updates.toolRunning).toBe(true)
    expect(messages(hear(RUNNING))).toMatchObject([{ uuid: 'call_1:use', blocks: [{ name: 'Bash', input: { command: 'npm test' } }] }])
    expect(messages(hear(DONE))).toMatchObject([
      { uuid: 'call_1:use', blocks: [{ input: { command: 'npm test' } }] },
      { uuid: 'call_1:result', role: 'user', blocks: [{ type: 'tool_result', toolUseId: 'call_1', content: 'PASS', isError: false }] },
    ])
    expect(updates.toolRunning).toBe(false)
  })

  it('that failed says why', () => {
    expect(blocks(hear(ANNOUNCED, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'failed', rawOutput: { error: 'No such file' } })).at(-1)).toMatchObject({ content: 'No such file', isError: true })
  })

  it('without an id, or in a state nobody knows, is said', () => {
    expect(hear({ ...ANNOUNCED, toolCallId: undefined })).toEqual([])
    expect(blocks(hear({ ...ANNOUNCED, status: 'dreaming' }))).toHaveLength(1)
    expect(updates.takeNotes()).toEqual([expect.stringContaining('a tool call without its id'), expect.stringContaining('"dreaming"')])
  })
})

describe('a subagent', () => {
  it('is kept apart from the conversation', () => {
    hear(says('Mine'))
    expect(hear(chunk('agent_message_chunk', 'msg_9', 'Its own', CHILD))).toEqual([])
    const tool = messages(hear({ ...ANNOUNCED, toolCallId: 'ses_child:call_1', ...CHILD }))
    expect(tool.map((m) => [m.isSidechain, m.blocks[0]?.type])).toEqual([[true, 'text'], [true, 'tool_use']])
    expect(hear(says(' and more'))).toEqual([{ type: 'text-delta', text: ' and more' }])
    expect(messages(updates.flush())).toMatchObject([{ isSidechain: false, blocks: [{ text: 'Mine and more' }] }])
  })

  it('does not count as how full the conversation is, nor name it', () => {
    expect(hear({ sessionUpdate: 'usage_update', used: 1, size: 2, ...CHILD })).toEqual([])
    hear({ sessionUpdate: 'session_info_update', title: 'Look around', _meta: { ...CHILD._meta } })
    expect(updates.takeTitle()).toBeNull()
  })
})

describe('what OpenCode tells about the session', () => {
  it('how full it is, its commands and its title', () => {
    expect(hear({ sessionUpdate: 'usage_update', used: 1540, size: 200000, cost: { amount: 0.012, currency: 'USD' } })).toEqual([{ type: 'context', used: 1540, window: 200000 }])
    expect(hear({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact the session' }] })).toEqual([{ type: 'commands', commands: [{ name: 'compact', description: 'Compact the session', argumentHint: '' }] }])
    hear({ sessionUpdate: 'session_info_update', title: 'Fix the tests' }, { sessionUpdate: 'session_info_update', title: 'New session - 2026-12-20T10:00:00.000Z' })
    expect([updates.takeTitle(), updates.takeTitle()]).toEqual(['Fix the tests', null])
  })

  it('that it will try again, and that it went on', () => {
    const retry = (value: unknown) => ({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': value } })
    hear(retry({ attempt: 1, nextRetryAt: '2026-12-02T12:00:05.000Z', error: { type: 'provider.rate-limit', message: 'Rate limit exceeded', status: 429 } }))
    expect(updates.retry).toEqual({ nextAtMs: Date.UTC(2026, 11, 2, 12, 0, 5), reason: 'Rate limit exceeded' })
    hear({ sessionUpdate: 'session_info_update', title: 'x' })
    expect(updates.retry).not.toBeNull()
    hear(retry(null))
    expect(updates.retry).toBeNull()
    hear(retry({}))
    expect(updates.retry).toEqual({ nextAtMs: null, reason: 'OpenCode did not say why' })
    hear(retry('soon'))
    expect(updates.takeNotes()).toEqual([expect.stringContaining('news of a retry')])
  })

  it('that it shortened the conversation', () => {
    const compaction = (status: string, more = {}) => ({ sessionUpdate: 'compaction_update', compactionId: 'msg_123', status, ...more })
    expect(hear(compaction('in_progress'), { sessionUpdate: 'compaction_summary_chunk' })).toEqual([])
    expect(messages(hear(compaction('completed', { summary: [{ type: 'text', text: 'So far' }] })))).toMatchObject([{ uuid: 'compaction:msg_123', blocks: [{ type: 'compact_summary', text: 'So far' }] }])
    for (const status of ['completed', 'failed', 'cancelled']) expect(blocks(hear(compaction(status)))).toMatchObject([{ type: 'recap' }])
    expect(updates.takeNotes()).toEqual([])
  })
})

describe('what cannot be read', () => {
  it('is said once for each kind, never shown as something else', () => {
    expect(hear({ sessionUpdate: 'hologram_projected' }, { sessionUpdate: 'hologram_projected' }, { sessionUpdate: 'plan', entries: [] }, {})).toEqual([])
    expect(updates.takeNotes()).toEqual(['"hologram_projected"', '"plan"', 'with no name'].map((name) => expect.stringContaining(name) as string))
    expect(updates.takeNotes()).toEqual([])
  })

  it.each([{}, { sessionId: SESSION }, { sessionId: SESSION, update: [] }])('damaged params: %o', (params) => {
    expect(updates.hear(params)).toEqual([])
    expect(updates.takeNotes()).toHaveLength(1)
  })

  it('a message without words, or a fullness that is no number', () => {
    expect(hear({ sessionUpdate: 'agent_message_chunk' }, { sessionUpdate: 'usage_update', used: '7', size: null })).toEqual([])
    expect(updates.takeNotes()).toHaveLength(2)
  })

  it("another session's updates are not this chat's", () => {
    expect(updates.hear({ sessionId: 'ses_2', update: says('Not yours') })).toEqual([])
    expect([updates.flush(), updates.takeNotes()]).toEqual([[], []])
  })
})
