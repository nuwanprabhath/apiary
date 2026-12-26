import { describe, expect, it, vi } from 'vitest'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { AcpUpdates, optionIdFor, permissionRequest, stopReasonOf } from '../../../src/main/providers/acp/acpEvents'
import { agyWords } from '../../../src/main/providers/antigravity/dialect'
import { log } from '../../../src/main/log/logger'

let ids = 0
const mapper = (replay = false): AcpUpdates => new AcpUpdates({ replay, nativeId: () => 's1', newId: () => `id-${String(++ids)}`, now: () => 5000 }, agyWords)

const chunk = (kind: string, text: string, messageId?: string) => ({ sessionUpdate: kind, content: { type: 'text', text }, ...(messageId === undefined ? {} : { messageId }) })
const messagesOf = (events: NormalizedChatEvent[]): TranscriptMessage[] => events.flatMap((e) => (e.type === 'message' ? [e.message] : []))
const call = (over: Record<string, unknown> = {}) => ({
  sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'run_command', status: 'in_progress', title: 'ls', kind: 'execute',
  args: { CommandLine: 'ls', toolSummary: 'List files' }, ...over,
})

describe('ACP updates to events', () => {
  it('user_message_chunk is a user message on a load, and nothing live', () => {
    const live = mapper()
    expect(live.update(chunk('user_message_chunk', 'hi'))).toEqual([])
    expect(live.flush()).toEqual([])
    const load = mapper(true)
    load.update(chunk('user_message_chunk', 'hel'))
    load.update(chunk('user_message_chunk', 'lo'))
    expect(messagesOf(load.flush())).toMatchObject([{ role: 'user', timestampMs: null, blocks: [{ type: 'text', text: 'hello' }] }])
  })

  it('agent_message_chunk streams, and is one message at the next item or the end', () => {
    const m = mapper()
    expect(m.update(chunk('agent_message_chunk', 'Hel', 'a'))).toEqual([{ type: 'text-delta', text: 'Hel' }])
    m.update(chunk('agent_message_chunk', 'lo', 'a'))
    const next = m.update(chunk('agent_message_chunk', 'Bye', 'b'))
    expect(messagesOf(next)).toMatchObject([{ role: 'assistant', blocks: [{ type: 'text', text: 'Hello' }] }])
    expect(messagesOf(m.flush())).toMatchObject([{ blocks: [{ type: 'text', text: 'Bye' }] }])
  })

  it('agent_thought_chunk is a thinking delta and its text is kept for the message', () => {
    const m = mapper()
    expect(m.update(chunk('agent_thought_chunk', 'count ', 's'))).toEqual([{ type: 'thinking-delta', at: 5000 }])
    m.update(chunk('agent_thought_chunk', 'primes', 's'))
    m.update(chunk('agent_message_chunk', 'done'))
    expect(messagesOf(m.flush())).toMatchObject([{ blocks: [{ type: 'thinking', text: 'count primes' }, { type: 'text', text: 'done' }] }])
  })

  it('tool_call is a tool_use message, and flushes the text before it', () => {
    const m = mapper()
    m.update(chunk('agent_message_chunk', 'looking'))
    const found = messagesOf(m.update(call()))
    expect(found).toMatchObject([
      { blocks: [{ type: 'text', text: 'looking' }] },
      { role: 'assistant', blocks: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'ls', description: 'List files' } }] },
    ])
    expect(m.toolRunning).toBe(true)
  })

  it('a tool_call that arrives finished brings its tool_result at once', () => {
    const found = messagesOf(mapper(true).update(call({ status: 'completed', rawOutput: { output: 'a\r\nb\r\nCommand exited with code 0.\r\n', exit_code: 0 } })))
    expect(found.map((x) => x.role)).toEqual(['assistant', 'user'])
    expect(found[1]?.blocks).toEqual([{ type: 'tool_result', toolUseId: 'c1', content: 'a\nb', isError: false }])
  })

  it('tool_call_update repeats the uuid with fuller input, and brings the result when it finishes', () => {
    const m = mapper()
    const [first] = messagesOf(m.update(call({ args: {} })))
    const [fuller] = messagesOf(m.update(call({ sessionUpdate: 'tool_call_update', status: 'pending' })))
    expect(fuller?.uuid).toBe(first?.uuid)
    expect(fuller?.blocks[0]).toMatchObject({ input: { command: 'ls' } })
    const done = messagesOf(m.update(call({ sessionUpdate: 'tool_call_update', status: 'failed', rawOutput: 'user denied' })))
    expect(done.at(-1)?.blocks).toEqual([{ type: 'tool_result', toolUseId: 'c1', content: 'user denied', isError: true }])
    expect(m.toolRunning).toBe(false)
  })

  it('plan is one checklist message when the turn ends', () => {
    const m = mapper()
    expect(m.update({ sessionUpdate: 'plan', entries: [{ content: 'one', status: 'completed' }, { content: 'two', status: 'pending' }] })).toEqual([])
    expect(messagesOf(m.flush())).toMatchObject([{ blocks: [{ type: 'text', text: '- [x] one\n- [ ] two' }] }])
    expect(m.flush()).toEqual([])
  })

  it('available_commands_update is commands', () => {
    expect(mapper().update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'plan', description: 'Plan' }] }))
      .toEqual([{ type: 'commands', commands: [{ name: 'plan', description: 'Plan', argumentHint: '' }] }])
  })

  it('current_mode_update and config_option_update are options', () => {
    expect(mapper().update({ sessionUpdate: 'current_mode_update', currentModeId: 'accept-edits' }))
      .toEqual([{ type: 'options', permissionMode: 'acceptEdits' }])
    const configOptions = [
      { id: 'model', currentValue: 'gemini-a', options: [{ value: 'gemini-a', name: 'A' }] },
      { id: 'thought_level', currentValue: 'high', options: [{ value: 'low', name: 'Low' }, { value: 'ultra_2' }, { name: 'No id' }] },
      { id: 'mode', currentValue: 'default', options: [] },
    ]
    expect(mapper().update({ sessionUpdate: 'config_option_update', configOptions })).toEqual([{
      type: 'options', model: 'gemini-a', effort: 'high', permissionMode: 'manual',
      models: [{ value: 'gemini-a', displayName: 'A', description: '', efforts: [{ id: 'low', label: 'Low' }, { id: 'ultra_2', label: 'ultra_2' }] }],
    }])
  })

  it('session_info_update is kept as the title and draws nothing', () => {
    const m = mapper()
    expect(m.update({ sessionUpdate: 'session_info_update', title: 'Say hi' })).toEqual([])
    expect(m.takeTitle()).toBe('Say hi')
    expect(m.takeTitle()).toBeNull()
  })

  it('usage_update is context', () => {
    expect(mapper().update({ sessionUpdate: 'usage_update', used: 10, size: 100 })).toEqual([{ type: 'context', used: 10, window: 100 }])
  })

  it('any other kind is ignored and its name logged once', () => {
    const info = vi.spyOn(log, 'info')
    const m = mapper()
    expect(m.update({ sessionUpdate: 'an_update_apiary_never_heard_of', secret: 'text' })).toEqual([])
    m.update({ sessionUpdate: 'an_update_apiary_never_heard_of' })
    expect(info.mock.calls.filter((c) => JSON.stringify(c).includes('an_update_apiary_never_heard_of'))).toHaveLength(1)
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret')
    info.mockRestore()
  })

  it.each([
    ['end_turn', false, 'done'], ['end_turn', true, 'denied'], ['cancelled', false, 'interrupted'],
    ['max_tokens', false, 'length'], ['max_turn_requests', false, 'length'], ['refusal', false, 'refused'],
  ] as const)('prompt result %s (denied %s) ends the turn as %s', (stopReason, denied, reason) => {
    expect(stopReasonOf({ stopReason }, denied)).toBe(reason)
  })

  it('streams nothing while the reply may be a notice of agy\'s, then all of it', () => {
    const m = mapper()
    const say = (text: string) => m.update(chunk('agent_message_chunk', text))
    expect(say('\n')).toEqual([])
    expect(say('⚠ Back up fir')).toEqual([])
    expect(say('st.\nThen')).toEqual([{ type: 'text-delta', text: '\n⚠ Back up first.\nThen' }])
    expect(say(' run it.')).toEqual([{ type: 'text-delta', text: ' run it.' }])
  })

  it('a turn is unreadable only when something was dropped and nothing was said', () => {
    const drop = { sessionUpdate: 'renamed_chunk' }
    const after = (...updates: Record<string, unknown>[]): boolean => {
      const m = mapper()
      for (const u of updates) m.update(u)
      return m.unreadable
    }
    expect(after()).toBe(false)
    expect(after(drop)).toBe(true)
    expect(after({ sessionUpdate: 'agent_message_chunk', content: { type: 'markdown', body: 'hi' } })).toBe(true)
    expect(after(drop, chunk('agent_message_chunk', 'Hi'))).toBe(false)
    expect(after(drop, call())).toBe(false)
    const m = mapper()
    m.noteStop({ stopReason: 'end_turn' })
    expect(m.unreadable).toBe(false)
    m.noteStop({ stopReason: 'finished' })
    expect(m.unreadable).toBe(true)
  })
})

describe('tool names and fields', () => {
  const useOf = (over: Record<string, unknown>) => messagesOf(mapper().update(call(over)))[0]?.blocks[0]

  it.each([
    ['read_file', { Path: '/a/b.txt' }, 'Read', { file_path: '/a/b.txt' }],
    ['write_file', { Path: '/a/b.txt', Content: 'hi' }, 'Write', { file_path: '/a/b.txt', content: 'hi' }],
    ['edit_file', { Path: '/a/b.txt', Target: 'old', Replacement: 'new' }, 'Edit', { file_path: '/a/b.txt', old_string: 'old', new_string: 'new' }],
    ['call_mcp_tool', { ServerName: 'db', ToolName: 'query', Arguments: { sql: 'x' } }, 'mcp__db__query', { sql: 'x' }],
    ['ask_question', { questions: [] }, 'ask_question', { questions: [] }],
  ])('%s', (name, args, drawn, input) => {
    expect(useOf({ name, args })).toMatchObject({ name: drawn, input })
  })

  it('an edit whose arguments have not arrived takes its file from the diff', () => {
    expect(useOf({ name: 'edit_file', args: {}, content: [{ type: 'diff', path: '/a', oldText: 'whole file', newText: 'whole file, changed' }] }))
      .toMatchObject({ name: 'Edit', input: { file_path: '/a' } })
  })

  it('a tool without a name keeps its title, and a diff is shown as one', () => {
    expect(useOf({ name: undefined, title: 'Change file', args: { x: 1 }, content: [{ type: 'diff', path: '/a', oldText: 'a', newText: 'b' }] }))
      .toMatchObject({ name: 'Change file', input: { x: 1, file_path: '/a', old_string: 'a', new_string: 'b' } })
  })

  it('a command with a failing exit code is an error', () => {
    const found = messagesOf(mapper().update(call({ status: 'completed', rawOutput: { output: 'no\r\nCommand exited with code 2.', exit_code: 2 } })))
    expect(found.at(-1)?.blocks[0]).toMatchObject({ content: 'no', isError: true })
  })
})

describe('permission requests', () => {
  const params = (options: unknown[]) => ({ toolCall: call({ name: 'write_file', args: { Path: '/a', Content: 'h' } }), options })
  const offered = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }]

  it('carries the translated name and input, and offers no "Always allow"', () => {
    expect(permissionRequest(params(offered), agyWords.tools)).toMatchObject({
      toolName: 'Write', input: { file_path: '/a', content: 'h' }, canAlwaysAllow: false,
    })
    expect(permissionRequest(params([...offered, { optionId: 'aa', kind: 'allow_always' }]), agyWords.tools).canAlwaysAllow).toBe(true)
  })

  it('a button never picks a wider permission', () => {
    expect(optionIdFor(params(offered), { behavior: 'allow' })).toBe('allow')
    expect(optionIdFor(params(offered), { behavior: 'allow', always: true })).toBe('allow')
    expect(optionIdFor(params(offered), { behavior: 'deny' })).toBe('deny')
    expect(optionIdFor(params([{ optionId: 'aa', kind: 'allow_always' }]), { behavior: 'allow' })).toBeNull()
    // Two of a kind reach differently far; a refusal is one either way.
    expect(optionIdFor(params([...offered, { optionId: 'wide', kind: 'allow_once' }]), { behavior: 'allow' })).toBeNull()
    expect(optionIdFor(params([...offered, { optionId: 'deny-too', kind: 'reject_once' }]), { behavior: 'deny' })).toBe('deny')
    expect(optionIdFor(params([{ kind: 'allow_once' }]), { behavior: 'allow' })).toBeNull()
  })
})
