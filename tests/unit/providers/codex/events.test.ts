/** The examples are those of Codex's documentation and types at rust-v0.180.0, with short ids. */
import { describe, expect, it } from 'vitest'
import { foldChatEvent } from '@shared/chatFold'
import { emptyChatState } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { asSessionId } from '@shared/domain/ids'
import { CodexUpdates } from '../../../../src/main/providers/codex/events'
import { unreadable } from '../../../../src/main/providers/program/words'

const at = { threadId: 't', turnId: 'u' }
const COMMAND = {
  type: 'commandExecution', id: 'c1', command: "/bin/zsh -lc 'npm test'", cwd: '/p', processId: null, source: 'agent', status: 'inProgress',
  commandActions: [{ type: 'unknown', command: 'npm test' }], aggregatedOutput: null, exitCode: null, durationMs: null,
}
const CHANGE = { type: 'fileChange', id: 'f1', status: 'inProgress', changes: [{ path: '/p/a.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' }] }

function begun() {
  const updates = new CodexUpdates({ threadId: 't', now: () => 1000 })
  const events: NormalizedChatEvent[] = []
  const hear = (method: string, params: unknown) => {
    const heard = updates.hear(method, params)
    events.push(...heard.events)
    return heard
  }
  hear('turn/started', { threadId: 't', turn: { id: 'u', status: 'inProgress', items: [], error: null } })
  const finish = (turn: Record<string, unknown> = {}) => hear('turn/completed', { threadId: 't', turn: { id: 'u', status: 'completed', items: [], error: null, durationMs: 9000, ...turn } })
  return {
    updates, events, hear, finish,
    item: (item: Record<string, unknown>, method = 'item/completed') => hear(method, { ...at, item }),
    /** The chat as it is drawn from everything heard. */
    chat: () => events.reduce(foldChatEvent, emptyChatState(asSessionId('t'), 'codex')),
    blocks: () => events.reduce(foldChatEvent, emptyChatState(asSessionId('t'), 'codex')).live.flatMap((m) => m.blocks),
  }
}

describe('a turn', () => {
  it('streams its text, and the finished message takes its place', () => {
    const { updates, hear, item, chat, finish } = begun()
    expect(updates.turnId).toBe('u')
    item({ type: 'agentMessage', id: 'm1', text: '', phase: null }, 'item/started')
    hear('item/agentMessage/delta', { ...at, itemId: 'm1', delta: 'Running' })
    hear('item/agentMessage/delta', { ...at, itemId: 'm1', delta: ' tests' })
    expect(chat()).toMatchObject({ status: 'busy', turnStartedAt: 1000, streaming: { text: 'Running tests' }, live: [] })
    item({ type: 'agentMessage', id: 'm1', text: 'Running tests.', phase: 'final_answer' })
    expect(chat()).toMatchObject({ streaming: null, live: [{ uuid: 'u:m1', role: 'assistant', timestampMs: 1000, blocks: [{ type: 'text', text: 'Running tests.' }] }] })
    expect(finish()).toEqual({ events: [], ended: { kind: 'finished' } })
    expect(updates.turnId).toBeNull()
  })

  it('keeps what was half said when it is cut off', () => {
    const { hear, finish, blocks } = begun()
    hear('item/reasoning/summaryTextDelta', { ...at, itemId: 'r1', delta: '**Plan**', summaryIndex: 0 })
    hear('item/reasoning/summaryPartAdded', { ...at, itemId: 'r1', summaryIndex: 1 })
    hear('item/reasoning/summaryTextDelta', { ...at, itemId: 'r1', delta: 'Look', summaryIndex: 1 })
    hear('item/agentMessage/delta', { ...at, itemId: 'm1', delta: 'I was about' })
    expect(finish({ status: 'interrupted' }).ended).toEqual({ kind: 'stopped' })
    expect(blocks()).toEqual([{ type: 'thinking', text: '**Plan**\n\nLook' }, { type: 'text', text: 'I was about' }])
  })

  it('shows a thought by its summary, or else its content, and nothing for an empty one', () => {
    const { hear, item, chat, blocks } = begun()
    hear('item/reasoning/textDelta', { ...at, itemId: 'r1', delta: 'hm', contentIndex: 0 })
    expect(chat().streaming).toMatchObject({ thinking: true })
    item({ type: 'reasoning', id: 'r1', summary: ['Look first.', 'Then run.'], content: ['raw'] })
    item({ type: 'reasoning', id: 'r2', summary: [], content: ['raw'] })
    item({ type: 'reasoning', id: 'r3', summary: [], content: [] })
    expect(blocks()).toEqual([{ type: 'thinking', text: 'Look first.\n\nThen run.' }, { type: 'thinking', text: 'raw' }])
  })

  it('shows the plan as it stood at the end', () => {
    const { hear, finish, blocks } = begun()
    hear('turn/plan/updated', { ...at, explanation: null, plan: [{ step: 'Run tests', status: 'inProgress' }] })
    hear('turn/plan/updated', { ...at, explanation: 'Nearly there', plan: [{ step: 'Run tests', status: 'completed' }, { step: 'Fix', status: 'pending' }] })
    finish()
    expect(blocks()).toEqual([{ type: 'text', text: 'Nearly there\n\n- [x] Run tests\n- [ ] Fix' }])
  })

  it('ends only by its own end: another thread, another turn and an error on the way do not end it', () => {
    const { updates, hear, events, finish } = begun()
    const before = events.length
    expect(hear('turn/completed', { threadId: 'other', turn: { id: 'u', status: 'completed' } }).ended).toBeNull()
    expect(hear('item/agentMessage/delta', { threadId: 'other', turnId: 'u', itemId: 'm', delta: 'not for you' }).events).toEqual([])
    expect(hear('turn/completed', { threadId: 't', turn: { id: 'older', status: 'completed' } }).ended).toBeNull()
    expect(events).toHaveLength(before)
    expect(updates.turnId).toBe('u')
    expect(finish({ status: 'failed', error: null }).ended).toEqual({ kind: 'failed', error: 'Codex failed without saying why.' })
  })

  it('an error it will try again after is said while it waits, until it goes on', () => {
    const { hear, events, chat } = begun()
    const failed = { ...at, willRetry: true, error: { message: 'stream disconnected', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } } } }
    expect(hear('error', failed).ended).toBeNull()
    expect(chat().retry).toEqual({ nextAtMs: null, reason: 'stream disconnected' })
    hear('thread/tokenUsage/updated', { threadId: 'other' })
    expect(chat().retry).not.toBeNull()
    hear('item/agentMessage/delta', { ...at, itemId: 'm', delta: 'Back' })
    expect(chat().retry).toBeNull()
    const before = events.length
    hear('item/agentMessage/delta', { ...at, itemId: 'm', delta: ' again' })
    expect(events.slice(before).map((e) => e.type)).toEqual(['text-delta'])
  })

  it('takes the reason from the error before it when its end has none', () => {
    const { hear, finish } = begun()
    hear('error', { ...at, willRetry: false, error: { message: 'It broke', codexErrorInfo: 'other' } })
    expect(finish({ status: 'failed' }).ended).toEqual({ kind: 'failed', error: 'It broke' })
  })
})

describe('tools', () => {
  it('a command is one row, from its start to its output', () => {
    const { updates, item, hear, chat } = begun()
    item(COMMAND, 'item/started')
    expect(updates.toolRunning).toBe(true)
    hear('item/commandExecution/outputDelta', { ...at, itemId: 'c1', delta: 'PASS\n' })
    item({ ...COMMAND, status: 'completed', aggregatedOutput: 'PASS\r\n', exitCode: 0, durationMs: 40 })
    expect(updates.toolRunning).toBe(false)
    expect(chat().live.map(({ uuid, role, blocks }) => ({ uuid, role, blocks }))).toEqual([
      { uuid: 'u:c1:use', role: 'assistant', blocks: [{ type: 'tool_use', id: 'u:c1', name: 'Bash', input: { command: 'npm test' } }] },
      { uuid: 'u:c1:result', role: 'user', blocks: [{ type: 'tool_result', toolUseId: 'u:c1', content: 'PASS\n', isError: false }] },
    ])
  })

  it.each([
    [{ status: 'failed', aggregatedOutput: 'no rule', exitCode: 2 }, 'no rule', true],
    [{ status: 'completed', aggregatedOutput: 'one failed', exitCode: 1 }, 'one failed', true],
    [{ status: 'declined' }, 'Not allowed.', true],
    [{ status: 'failed' }, 'It failed, and Codex did not say why.', true],
    [{ status: 'completed', exitCode: 0 }, '', false],
  ])('a command that ended %o', (end, content, isError) => {
    const { item, blocks } = begun()
    item({ ...COMMAND, ...end })
    expect(blocks()[1]).toEqual({ type: 'tool_result', toolUseId: 'u:c1', content, isError })
  })

  it.each([
    ["/bin/zsh -lc 'npm test'", 'npm test'],
    ['/usr/bin/bash -lc ls', 'ls'],
    // Not that wrapping exactly, so shown whole.
    ["/tmp/zsh -lc 'npm test'", "/tmp/zsh -lc 'npm test'"],
    ["/bin/zsh -lc 'a' && rm -rf 'b'", "/bin/zsh -lc 'a' && rm -rf 'b'"],
    ["/bin/zsh -lc 'echo '\"'\"'hi'\"'\"''", "/bin/zsh -lc 'echo '\"'\"'hi'\"'\"''"],
  ])('%s is shown as %s', (command, shown) => {
    const { item, blocks } = begun()
    item({ ...COMMAND, command })
    expect(blocks()[0]).toMatchObject({ input: { command: shown } })
  })

  it('a command Codex says only reads one file is a read, with the command beside it', () => {
    const { item, blocks } = begun()
    const read = { type: 'read', command: 'cat a.ts', name: 'a.ts', path: '/p/a.ts' }
    item({ ...COMMAND, commandActions: [read], command: "/bin/zsh -lc 'cat a.ts'" })
    item({ ...COMMAND, id: 'c2', commandActions: [{ ...read, path: null }] })
    item({ ...COMMAND, id: 'c3', commandActions: [read, { type: 'unknown', command: 'rm a.ts' }] })
    expect(blocks().filter((b) => b.type === 'tool_use').map(({ name, input }) => ({ name, input }))).toEqual([
      { name: 'Read', input: { file_path: '/p/a.ts', command: 'cat a.ts' } }, { name: 'Bash', input: { command: 'npm test' } }, { name: 'Bash', input: { command: 'npm test' } },
    ])
  })

  it('a change of several files is a row for each, and grows while it is made', () => {
    const { updates, item, hear, chat, blocks } = begun()
    item(CHANGE, 'item/started')
    const changes = [
      ...CHANGE.changes, { path: '/p/new.ts', kind: { type: 'add' }, diff: 'x' }, { path: '/p/old.ts', kind: { type: 'delete' }, diff: '' },
      { path: '/p/b.ts', kind: { type: 'update', move_path: '/p/c.ts' }, diff: '' }, { path: '/p/d.ts', kind: { type: 'folded' } },
    ]
    hear('item/fileChange/patchUpdated', { ...at, itemId: 'f1', changes })
    expect(updates.changesOf('u', 'f1')).toEqual(changes)
    expect(chat().live).toHaveLength(1)
    item({ ...CHANGE, changes, status: 'completed' })
    const calls = blocks().filter((b) => b.type === 'tool_use')
    expect(calls.map((c) => [c.name, c.input])).toEqual([
      ['Edit', { file_path: '/p/a.ts', diff: CHANGE.changes[0]?.diff }], ['Write', { file_path: '/p/new.ts', diff: 'x' }], ['Delete', { file_path: '/p/old.ts', diff: '' }],
      ['Edit', { file_path: '/p/b.ts', moved_to: '/p/c.ts', diff: '' }], ['Edit', { path: '/p/d.ts', kind: { type: 'folded' } }],
    ])
    expect(blocks().filter((b) => b.type === 'tool_result').map((r) => r.toolUseId)).toEqual(calls.map((c) => c.id))
    expect(updates.changesOf('u', 'f1')).toBeNull()
  })

  it('an MCP tool has the name Apiary knows such tools by, and its text or its error', () => {
    const { item, blocks } = begun()
    const call = { type: 'mcpToolCall', id: 'x1', server: 'docs', tool: 'search', status: 'completed', arguments: { q: 'a' }, result: {}, error: null }
    item(call)
    item({ ...call, id: 'x2', result: { content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] } })
    item({ ...call, id: 'x3', result: { rows: 3 } })
    item({ ...call, id: 'x4', status: 'failed', result: null, error: { message: 'no such page' } })
    expect(blocks()[0]).toEqual({ type: 'tool_use', id: 'u:x1', name: 'mcp__docs__search', input: { q: 'a' } })
    expect(blocks().filter((b) => b.type === 'tool_result').map((r) => [r.content, r.isError])).toEqual([['', false], ['one\ntwo', false], ['{"rows":3}', false], ['no such page', true]])
  })
})

describe('what no reader knows', () => {
  it('an item of an unknown kind is a row that says what was sent', () => {
    const { updates, item, blocks } = begun()
    item({ type: 'webSearch', id: 'w1', query: 'wrens' })
    item({ type: 'hologram', id: 'h1', status: 'failed', beam: 3 })
    item({ id: 'h2' })
    expect(blocks().filter((b) => b.type === 'tool_use').map((b) => [b.name, b.input])).toEqual([['webSearch', { query: 'wrens' }], ['hologram', { beam: 3 }], ['unknown', {}]])
    expect(updates.unreadable).toBe(false)
  })

  it('a turn of nothing else is unreadable, which the chat says; one that also answered is not', () => {
    const quiet = begun()
    quiet.hear('item/hologram/projected', { ...at, beam: 3 })
    quiet.hear('turn/diff/updated', { ...at, diff: '' })
    quiet.finish()
    expect(quiet.updates.unreadable).toBe(true)
    quiet.hear('turn/started', { threadId: 't', turn: { id: 'v' } })
    expect(quiet.updates.unreadable).toBe(false)
    const spoken = begun()
    spoken.hear('item/hologram/projected', at)
    spoken.item({ type: 'agentMessage', id: 'm1', text: 'Done.' })
    expect(spoken.updates.unreadable).toBe(false)
    expect(unreadable('Codex', '0.181.0')).toContain('Codex 0.181.0 answered in a way Apiary cannot read')
  })

  it.each([
    ['item/completed', { ...at, item: null }], ['item/completed', { ...at, item: { type: 'agentMessage' } }], ['item/started', at],
    ['item/agentMessage/delta', { ...at, itemId: 'm', delta: 4 }], ['item/fileChange/patchUpdated', { ...at, itemId: 'nobody', changes: [] }],
    ['turn/plan/updated', { ...at, plan: 'soon' }], ['thread/tokenUsage/updated', { ...at, tokenUsage: { last: {} } }], ['model/rerouted', at], ['item/completed', null],
  ])('damaged %s %o draws nothing and breaks nothing', (method, params) => {
    const { hear, finish, blocks } = begun()
    expect(hear(method, params)).toEqual({ events: [], ended: null })
    expect(finish()).toEqual({ events: [], ended: { kind: 'finished' } })
    expect(blocks()).toEqual([])
  })
})

it('the context meter is the last request, not the sum of all', () => {
  const { hear, chat } = begun()
  hear('thread/tokenUsage/updated', { ...at, tokenUsage: { total: { totalTokens: 9000 }, last: { totalTokens: 5200 }, modelContextWindow: 272_000 } })
  expect(chat()).toMatchObject({ contextUsed: 5200, contextWindow: 272_000 })
  expect(hear('thread/tokenUsage/updated', { ...at, tokenUsage: { last: { totalTokens: 1 }, modelContextWindow: null } }).events).toEqual([])
})

it('a model swapped by the service, and a shortened conversation, are said', () => {
  const { hear, item, chat, blocks } = begun()
  hear('model/rerouted', { ...at, fromModel: 'gpt-6.1-sol', toModel: 'gpt-6.1-luna', reason: 'highDemand' })
  item({ type: 'contextCompaction', id: 'k1' })
  expect(chat().model).toBe('gpt-6.1-luna')
  expect(blocks()).toEqual([
    { type: 'recap', text: 'Codex went on with gpt-6.1-luna instead of gpt-6.1-sol.' },
    { type: 'recap', text: 'Codex shortened the conversation to make room for more.' },
  ])
})
