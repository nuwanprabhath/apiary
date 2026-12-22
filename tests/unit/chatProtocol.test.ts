import { must } from './support/must'
import { describe, it, expect } from 'vitest'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import {
  contextUsageOf, parseLine, permissionReply, permissionRequestOf, reduce, userLine, controlLine, type Line, promptSuggestionOf,
} from '../../src/main/chat/protocol'
import { asSessionId } from '@shared/domain/ids'

/** The shape of a real turn, as `claude` 2.1.286 printed it: a Write that needed permission. */
const TURN: Line[] = [
  { type: 'system', subtype: 'init', model: 'claude-haiku-4-5', permissionMode: 'default', session_id: 's' },
  { type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'text', text: 'make hello.txt' }] } },
  { type: 'stream_event', event: { type: 'message_start' } },
  { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking' } } },
  { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text', text: '' } } },
  { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Writ' } } },
  { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ing it.' } } },
  {
    type: 'assistant', uuid: 'a1',
    message: {
      role: 'assistant', content: [{ type: 'text', text: 'Writing it.' }],
      usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200 },
    },
  },
  {
    type: 'assistant', uuid: 'a2',
    message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'hello.txt', content: 'hi' } }] },
  },
  {
    type: 'control_request', request_id: 'r1',
    request: {
      subtype: 'can_use_tool', tool_name: 'Write', description: 'hello.txt',
      input: { file_path: 'hello.txt', content: 'hi' },
      permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    },
  },
]

const run = (events: Line[], from: ChatState = { ...emptyChatState(asSessionId('s')), status: 'busy' }): ChatState =>
  events.reduce(reduce, from)

describe('chat protocol', () => {
  it('reads the model and permission mode from init', () => {
    const s = run(TURN.slice(0, 1))
    expect(s.model).toBe('claude-haiku-4-5')
    expect(s.permissionMode).toBe('default')
  })

  it('streams text as it is written, then hands it to the whole message', () => {
    const streaming = run(TURN.slice(0, 7))
    expect(streaming.streaming).toMatchObject({ text: 'Writing it.', thinking: false })
    const done = run(TURN.slice(0, 8))
    expect(done.streaming).toBeNull()
    expect(done.live.map((m) => m.uuid)).toEqual(['u1', 'a1'])
    expect(done.contextUsed).toBe(1210)
  })

  it('shows thinking while a thinking block streams, with Claude\'s token estimate', () => {
    const s = reduce(run(TURN.slice(0, 4)), { type: 'system', subtype: 'thinking_tokens', estimated_tokens: 340 })
    expect(s.streaming).toMatchObject({ text: '', thinking: true, thinkingTokens: 340 })
  })

  it('remembers how long a thinking block took, by its message', () => {
    let s = reduce(run(TURN.slice(0, 3)), must(TURN[3]), 1000)
    s = reduce(s, { type: 'system', subtype: 'thinking_tokens', estimated_tokens: 512 }, 1500)
    s = reduce(s, { type: 'assistant', uuid: 'th1', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '' }] } }, 5200)
    expect(s.thoughts).toEqual({ th1: { seconds: 4, tokens: 512 } })
  })

  it('collects a permission prompt, once, and forgets it when Claude cancels it', () => {
    const s = run([...TURN,must(TURN[TURN.length - 1])])
    expect(s.permissions).toEqual([{
      requestId: 'r1', toolName: 'Write', description: 'hello.txt',
      input: { file_path: 'hello.txt', content: 'hi' }, canAlwaysAllow: true,
    }])
    expect(reduce(s, { type: 'control_cancel_request', request_id: 'r1' }).permissions).toEqual([])
  })

  it('ends a turn idle, with the context window from the result', () => {
    const s = run([...TURN, { type: 'result', subtype: 'success', modelUsage: { m: { contextWindow: 200000 } } }])
    expect(s.status).toBe('idle')
    expect(s.permissions).toEqual([])
    expect(s.contextWindow).toBe(200000)
  })

  it('keeps a message once even if it is seen twice, and ignores subagent streaming', () => {
    const s = run([must(TURN[7]), must(TURN[7])])
    expect(s.live).toHaveLength(1)
    const sub = reduce(s, { type: 'stream_event', parent_tool_use_id: 't9', event: { type: 'message_start' } })
    expect(sub).toBe(s)
  })

  it("keeps a subagent's own messages out of the conversation, even after the main turn ended", () => {
    // As claude 2.1.288 printed a background Agent: the subagent's tool call, its tool result and
    // its report arrive as whole messages, told apart only by parent_tool_use_id. They are written
    // to the subagent's own file, never the session's, so shown here they would vanish later.
    const idle = run(TURN)
    const sub: Line[] = [
      { type: 'assistant', uuid: 'sa1', parent_tool_use_id: 'toolu_bg', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't7', name: 'Bash', input: { command: 'echo hi' } }] } },
      { type: 'user', uuid: 'su1', parent_tool_use_id: 'toolu_bg', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't7', content: 'hi' }] } },
      { type: 'assistant', uuid: 'sa2', parent_tool_use_id: 'toolu_bg', message: { role: 'assistant', content: [{ type: 'text', text: 'SUBAGENT REPORT' }] } },
    ]
    expect(sub.reduce((s, e) => reduce(s, e), idle)).toBe(idle)
  })

  it('answers a permission prompt the way the SDK does', () => {
    const prompt = permissionRequestOf(must(TURN[9]))
    expect(prompt).not.toBeNull()
    const pending = prompt!.pending
    expect(permissionReply('r1', { behavior: 'allow' }, pending)).toEqual({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'r1', response: { behavior: 'allow', updatedInput: pending.input } },
    })
    expect(permissionReply('r1', { behavior: 'allow', always: true }, pending).response).toMatchObject({
      response: { updatedPermissions: pending.suggestions },
    })
    expect(permissionReply('r1', { behavior: 'deny' }, pending).response).toMatchObject({
      response: { behavior: 'deny', message: 'The user declined this.' },
    })
  })

  it('writes user messages and control requests as the SDK does', () => {
    expect(userLine('hi')).toEqual({
      type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] }, parent_tool_use_id: null, session_id: '',
    })
    expect(controlLine('c1', { subtype: 'interrupt' })).toEqual({ type: 'control_request', request_id: 'c1', request: { subtype: 'interrupt' } })
  })

  it('ignores what a login shell prints before claude starts', () => {
    expect(parseLine('Welcome to Ubuntu')).toBeNull()
    expect(parseLine('{"type":"result"')).toBeNull()
    expect(parseLine('{"type":"result"}')).toEqual({ type: 'result' })
  })

  it('keeps a message sent mid-turn queued until claude replays it, and ends that turn idle with one result', () => {
    const sent = { ...run(TURN.slice(0, 3)), queued: [{ id: 'q1', text: 'and lint too', sentAt: 0 }] }
    const replayed = reduce(sent, { type: 'user', uuid: 'q-uuid', isReplay: true, message: { role: 'user', content: [{ type: 'text', text: 'and lint too' }] } })
    expect(replayed.queued).toEqual([])
    expect(replayed.live.map((m) => m.uuid)).toContain('q-uuid')
    expect(reduce(replayed, { type: 'result', duration_ms: 4200 }, 5000)).toMatchObject({ status: 'idle', lastTurn: { durationMs: 4200, endedAt: 5000 } })
    // Still queued when the turn ends: the turn is over, and the message waits to be taken in.
    expect(reduce(sent, { type: 'result' }, 5000)).toMatchObject({ status: 'idle', turnStartedAt: null, queued: [{ id: 'q1' }] })
  })

  it('a turn ends idle even while a sent message is still queued, so an unreplayed message cannot keep the chat busy', () => {
    const idle: ChatState = { ...emptyChatState(asSessionId('s')), status: 'idle', queued: [{ id: 'q1', text: 'x', sentAt: 0 }] }
    const answered = reduce(idle, { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] } }, 1000)
    expect(answered).toMatchObject({ status: 'busy', turnStartedAt: 1000 })
    expect(reduce(answered, { type: 'result' }, 5000)).toMatchObject({ status: 'idle', turnStartedAt: null, queued: [{ id: 'q1', text: 'x' }] })
  })

  it('lines claude took in together, as one replay with a text block each, all leave the queue', () => {
    const queued = ['B', 'C', 'D'].map((t, i) => ({ id: `q${i}`, text: `[Check-back ${t}]`, sentAt: 0 }))
    const sent = { ...run(TURN.slice(0, 3)), queued }
    // As claude 2.1.341 replays lines that queued up while it was idle: each block but the last ends in a newline.
    const content = [{ type: 'text', text: '[Check-back B]\n' }, { type: 'text', text: '[Check-back C]\n' }, { type: 'text', text: '[Check-back D]' }]
    expect(reduce(sent, { type: 'user', uuid: 'merged', isReplay: true, message: { role: 'user', content } }).queued).toEqual([])
  })

  it('a replayed message makes an idle chat busy, and leaves the queue', () => {
    const idle: ChatState = { ...emptyChatState(asSessionId('s')), status: 'idle', queued: [{ id: 'q1', text: 'x', sentAt: 0 }] }
    const replayed = reduce(idle, { type: 'user', uuid: 'q-uuid', isReplay: true, message: { role: 'user', content: [{ type: 'text', text: 'x' }] } }, 9000)
    expect(replayed).toMatchObject({ status: 'busy', turnStartedAt: 9000, queued: [] })
  })

  // As claude 2.1.353 printed it on `set_model` with no turn running; no `result` ever follows.
  const MODEL_CHANGED: Line = {
    type: 'user', uuid: 'm1', parent_tool_use_id: null, isReplay: true, local_command_run: { command: 'model', args: 'opus' },
    message: { role: 'user', content: '<local-command-stdout>Set model to `opus (claude-opus-5-5)`</local-command-stdout>' },
  }

  it('a model change is shown in an idle chat without making it busy', () => {
    const after = reduce({ ...emptyChatState(asSessionId('s')), status: 'idle' }, MODEL_CHANGED, 9000)
    expect(after).toMatchObject({ status: 'idle', turnStartedAt: null })
    expect(after.live).toHaveLength(1)
  })

  it('a model change during a turn leaves the turn running and its queue alone', () => {
    const busy = { ...run(TURN.slice(0, 3)), queued: [{ id: 'q1', text: 'next', sentAt: 0 }] }
    expect(reduce(busy, MODEL_CHANGED)).toMatchObject({ status: 'busy', turnStartedAt: busy.turnStartedAt, queued: busy.queued })
  })

  it.each([
    ['the sent text has trailing whitespace', 'and lint too  ', 'and lint too'],
    ['the replayed text has trailing whitespace', 'and lint too', 'and lint too  '],
  ])('takes a replayed message as the queued one when %s', (_why, queuedText, replayedText) => {
    const sent = { ...run(TURN.slice(0, 3)), queued: [{ id: 'q1', text: queuedText, sentAt: 0 }] }
    const replayed = reduce(sent, { type: 'user', uuid: 'q-uuid', isReplay: true, message: { role: 'user', content: [{ type: 'text', text: replayedText }] } })
    expect(replayed.queued).toEqual([])
  })

  it('is busy from the first streamed message of a turn nobody sent — a background task finishing', () => {
    const idle = { ...emptyChatState(asSessionId('s')), status: 'idle' as const }
    const s = reduce(idle, { type: 'stream_event', event: { type: 'message_start' } }, 7000)
    expect(s).toMatchObject({ status: 'busy', turnStartedAt: 7000 })
  })

  it('tracks the background tasks claude reports', () => {
    const s = reduce(emptyChatState(asSessionId('s')), { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'Sleep' }] }, 1000)
    expect(s.backgroundTasks).toEqual([{ taskId: 'b1', description: 'Sleep', kind: 'shell', command: null, startedAtMs: 1000 }])
    // A task already listed keeps when it was first seen; an agent task is one.
    const later = reduce(s, { type: 'system', subtype: 'background_tasks_changed', tasks: [
      { task_id: 'b1', task_type: 'local_bash', description: 'Sleep' }, { task_id: 'a1', task_type: 'local_agent', description: 'Review' },
    ] }, 9000)
    expect(later.backgroundTasks).toMatchObject([{ taskId: 'b1', startedAtMs: 1000 }, { taskId: 'a1', kind: 'agent', startedAtMs: 9000 }])
    expect(reduce(s, { type: 'system', subtype: 'background_tasks_changed', tasks: [] }).backgroundTasks).toEqual([])
  })

  it("drops a task from claude's list when claude says its run ended, even with no new list", () => {
    // Recorded from claude 2.1.334: each run ends with task_updated (status completed) and task_notification.
    const two = reduce(emptyChatState(asSessionId('s')), { type: 'system', subtype: 'background_tasks_changed', tasks: [
      { task_id: 'a1', task_type: 'local_agent', description: 'Read the flavours page' }, { task_id: 'a2', task_type: 'local_agent', description: 'Read the AZ pages' },
    ] }, 1000)
    const updated = reduce(two, { type: 'system', subtype: 'task_updated', task_id: 'a1', run_id: 'r1', patch: { status: 'completed', end_time: 2000 } })
    expect(updated.backgroundTasks?.map((t) => t.taskId)).toEqual(['a2'])
    expect(reduce(two, { type: 'system', subtype: 'task_notification', task_id: 'a2', status: 'completed' }).backgroundTasks?.map((t) => t.taskId)).toEqual(['a1'])
    // A patch that is not an end leaves the task listed.
    expect(reduce(two, { type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { status: 'running' } }).backgroundTasks).toHaveLength(2)
  })

  it("keeps claude's suggested next prompt until a new turn starts", () => {
    // Recorded from claude 2.1.334 with `promptSuggestions: true` in initialize, after the second turn.
    const idle = { ...emptyChatState(asSessionId('s')), status: 'idle' as const }
    const line = { type: 'prompt_suggestion', suggestion: 'make it accept any number of arguments', uuid: 'u', session_id: 's' }
    const suggested = reduce(idle, line)
    expect(suggested.promptSuggestion).toBe('make it accept any number of arguments')
    const next = reduce(suggested, { type: 'stream_event', event: { type: 'message_start' } }, 5000)
    expect(next.promptSuggestion).toBeNull()
    // One that arrives while a turn runs is stale before it is seen.
    expect(reduce(next, line).promptSuggestion).toBeNull()
  })

  it('never suggests a slash command or a shell escape, and folds a suggestion onto one line', () => {
    expect(promptSuggestionOf({ suggestion: '/clear' })).toBeNull()
    expect(promptSuggestionOf({ suggestion: '  !rm -rf build' })).toBeNull()
    expect(promptSuggestionOf({ suggestion: '   ' })).toBeNull()
    expect(promptSuggestionOf({})).toBeNull()
    expect(promptSuggestionOf({ suggestion: 'run the\n tests  again' })).toBe('run the tests again')
  })

  it('reads the context from get_context_usage', () => {
    expect(contextUsageOf({ totalTokens: 27682, maxTokens: 200000, percentage: 14 })).toEqual({ used: 27682, window: 200000 })
    expect(contextUsageOf({})).toBeNull()
  })
})
