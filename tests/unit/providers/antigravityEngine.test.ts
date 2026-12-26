import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASK_USER_QUESTION } from '@shared/askQuestion'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { OUTSIDE_CONVERSATION_TEXT } from '@shared/domain/provider'
import { createAntigravityChat } from '../../../src/main/providers/antigravity/chat'
import type { ChatEngine, ChatOptions, ChatSink } from '../../../src/main/providers/types'
import { AGY_ID, antigravityDeps, configOptions, ScriptedAgy, type Message } from '../../fixtures/scriptedAgy'

const ID = asSessionId(AGY_ID)
const CWD = '/work'

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

function sink() {
  const moved: [SessionId, SessionId][] = []
  const s: ChatSink = { changed: () => {}, moved: (a, b) => { moved.push([a, b]) } }
  return { s, moved }
}

const request = (options: ChatOptions = {}) => ({ cwd: CWD, account: null, policy: null, extra: null, options, forkOf: null, named: asSessionId })

async function created(agy = new ScriptedAgy(), options: ChatOptions = {}) {
  const world = antigravityDeps(agy)
  const chat = createAntigravityChat(world.deps)
  const pending = chat.create?.(request(options), sink().s, new AbortController().signal)
  if (pending === undefined) throw new Error('no create')
  await settle()
  return { ...world, agy, engine: await pending }
}

async function opened(world: ReturnType<typeof antigravityDeps>, options: ChatOptions = {}) {
  const heard = sink()
  const engine = createAntigravityChat(world.deps).open(
    { ...request(options), sessionId: ID, nativeId: AGY_ID, fresh: false }, heard.s,
  )
  await vi.waitFor(() => { expect(engine.current.status).not.toBe('starting') })
  return { engine, ...heard }
}

const toolCall = (status: string, over: Record<string, unknown> = {}) => ({
  sessionUpdate: status === 'in_progress' ? 'tool_call' : 'tool_call_update', toolCallId: 't1', name: 'run_command', status,
  args: { CommandLine: 'touch x' }, title: 'touch x', ...over,
})

const askPermission = (agy: ScriptedAgy, options: { optionId: string; kind: string; name?: string }[] = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }]): void => {
  agy.say({ id: '1', method: 'session/request_permission', params: { sessionId: AGY_ID, toolCall: toolCall('pending'), options } })
}

const state = (engine: ChatEngine): ChatState => engine.current

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a new chat', () => {
  it('has agy\'s id, and is sent the default model and Manual before any prompt', async () => {
    const { engine, agy, engines } = await created(new ScriptedAgy(), { model: 'gemini-b' })
    expect(engine.sessionId).toBe(ID)
    expect(state(engine)).toMatchObject({ status: 'idle', provider: 'antigravity' })
    expect(agy.calls('session/new')[0]?.params).toEqual({ cwd: CWD, mcpServers: [] })
    expect(agy.calls('session/set_config_option').map((m) => m.params)).toEqual([{ sessionId: AGY_ID, configId: 'model', value: 'gemini-b' }])
    expect(agy.calls('session/set_mode')[0]?.params).toEqual({ sessionId: AGY_ID, modeId: 'default' })
    expect(engines.get(ID)).toMatchObject({ model: 'gemini-b', permissionMode: 'manual' })
  })

  it('offers neither files nor a terminal', async () => {
    const { agy } = await created()
    expect(agy.calls('initialize')[0]?.params).toMatchObject({ protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } })
    expect(JSON.stringify(agy.calls('initialize')[0]?.params)).not.toMatch(/"fs"|"terminal"/)
  })

  it('always settles: an agy that never answers is ended', async () => {
    const agy = new ScriptedAgy({ 'session/new': () => {} })
    const world = antigravityDeps(agy)
    const pending = createAntigravityChat(world.deps).create?.(request(), sink().s, new AbortController().signal)
    const failed = pending?.catch((e: unknown) => String(e))
    await settle(60_000)
    await expect(failed).resolves.toMatch(/did not answer|not answered/)
    expect(agy.stopped).toBe(true)
  })

  it('a signed-out agy is reported, and its process ended', async () => {
    const agy = new ScriptedAgy({ 'session/new': (m, a) => { a.error(m, -32000, 'Authentication required') } })
    const world = antigravityDeps(agy)
    const failed = createAntigravityChat(world.deps).create?.(request(), sink().s, new AbortController().signal).catch((e: unknown) => String(e))
    await settle()
    await expect(failed).resolves.toMatch(/signed out/i)
    expect(agy.stopped).toBe(true)
    expect(world.reports).toContainEqual({ readiness: 'signed-out' })
  })

  it('initialize narrows the capabilities and never widens them', async () => {
    const agy = new ScriptedAgy({
      initialize: (m, a) => { a.result(m, { agentCapabilities: { loadSession: false, sessionCapabilities: { fork: {} } }, agentInfo: { version: '1.6.3' } }) },
    })
    const { reports } = await created(agy)
    const seen = reports.find((r) => r.capabilities !== undefined)
    expect(seen).toMatchObject({ version: '1.6.3' })
    expect(seen?.capabilities?.sessions).toMatchObject({ import: false, changeSurface: false })
    expect(seen?.capabilities?.chat?.fork).toBe(false)
  })
})

describe('a permission mode agy refuses', () => {
  const refusing = (): ScriptedAgy => new ScriptedAgy({ 'session/set_mode': (m, a) => { a.error(m, -32602, 'unknown mode') } })

  it('stops a new chat, since agy would act without asking', async () => {
    const agy = refusing()
    const failed = createAntigravityChat(antigravityDeps(agy).deps).create?.(request(), sink().s, new AbortController().signal).catch((e: unknown) => String(e))
    await settle()
    await expect(failed).resolves.toContain('did not accept the permission mode')
    expect(agy.stopped).toBe(true)
  })

  it('stops a chat opened again, and sends none of its waiting messages', async () => {
    const agy = refusing()
    const engine = createAntigravityChat(antigravityDeps(agy).deps).open({ ...request(), sessionId: ID, nativeId: AGY_ID, fresh: false }, sink().s)
    engine.send('run it')
    await vi.waitFor(() => { expect(engine.current.status).toBe('exited') })
    expect(state(engine)).toMatchObject({ status: 'exited', error: expect.stringContaining('did not accept the permission mode') as string })
    expect(agy.calls('session/prompt')).toEqual([])
  })

  it('leaves a running chat in the mode it has', async () => {
    const agy = new ScriptedAgy({
      'session/set_mode': (m, a) => { if (m.params?.modeId === 'default') a.result(m, {}); else a.error(m, -32602, 'unknown mode') },
    })
    const { engine } = await created(agy)
    engine.setPermissionMode('auto')
    await settle()
    expect(state(engine)).toMatchObject({ status: 'idle', permissionMode: 'manual' })
  })
})

describe('a choice agy refuses in a running chat', () => {
  const taking = (method: string, key: string, good: readonly string[]): ScriptedAgy => new ScriptedAgy({
    [method]: (m, a) => { if (good.includes(String(m.params?.[key]))) a.result(m, {}); else a.error(m, -32602, 'refused') },
  })
  const said = (engine: ChatEngine): string => JSON.stringify(state(engine).live)

  it('a mode is not kept, so the chat opens again in the one it has, and the person is told', async () => {
    const { engine, engines } = await created(taking('session/set_mode', 'modeId', ['default']))
    engine.setPermissionMode('auto')
    expect(engines.get(ID)?.permissionMode).toBe('auto')
    await settle()
    expect(engines.get(ID)?.permissionMode).toBe('manual')
    expect(said(engine)).toContain('did not accept the permission mode')
  })

  it('a model gives way to the last one agy took, also after two refusals in a row', async () => {
    const { engine, engines } = await created(taking('session/set_config_option', 'value', ['gemini-a']), { model: 'gemini-a' })
    engine.setModel('gemini-b')
    engine.setModel('gemini-c')
    await settle()
    expect(engines.get(ID)?.model).toBe('gemini-a')
    expect(said(engine)).toContain('did not accept the model')
  })

  it('an effort with none before it leaves agy its own', async () => {
    const { engine, engines } = await created(taking('session/set_config_option', 'value', []))
    engine.setEffort('low')
    await settle()
    expect(engines.get(ID)?.effort).toBeNull()
  })

  it('a choice made since stands', async () => {
    const { engine, engines } = await created(taking('session/set_config_option', 'value', ['gemini-c']))
    engine.setModel('gemini-b')
    engine.setModel('gemini-c')
    await settle()
    expect(engines.get(ID)?.model).toBe('gemini-c')
    expect(said(engine)).not.toContain('did not accept')
  })

  it('one that got no answer because agy ended is kept for the next start', async () => {
    const { engine, engines, agy } = await created(new ScriptedAgy({ 'session/set_config_option': () => {} }))
    engine.setModel('gemini-b')
    await settle()
    await engine.stop()
    expect(agy.stopped).toBe(true)
    expect(engines.get(ID)?.model).toBe('gemini-b')
  })
})

describe('an existing chat', () => {
  it('the stored model and mode are sent after a load, before any prompt', async () => {
    const agy = new ScriptedAgy()
    const world = antigravityDeps(agy)
    world.engines.set(ID, { needsLoad: true, model: 'gemini-b', effort: 'low', permissionMode: 'plan' })
    const engine = createAntigravityChat(world.deps).open({ ...request({ model: 'gemini-a' }), sessionId: ID, nativeId: AGY_ID, fresh: false }, sink().s)
    engine.send('early')
    expect(state(engine).queued).toHaveLength(1)
    await vi.waitFor(() => { expect(agy.calls('session/prompt')).toHaveLength(1) })
    expect(agy.sent.map((m) => m.method)).toEqual([
      'initialize', 'session/load', 'session/set_config_option', 'session/set_config_option', 'session/set_mode', 'session/prompt',
    ])
    expect(agy.sent.slice(2, 5).map((m) => m.params)).toEqual([
      { sessionId: AGY_ID, configId: 'model', value: 'gemini-b' },
      { sessionId: AGY_ID, configId: 'thought_level', value: 'low' },
      { sessionId: AGY_ID, modeId: 'plan' },
    ])
    expect(state(engine).queued).toEqual([])
    expect(state(engine).status).toBe('busy')
  })

  it('a stored effort agy does not offer is left out, and nothing is said of it', async () => {
    const agy = new ScriptedAgy()
    const world = antigravityDeps(agy)
    world.engines.set(ID, { needsLoad: true, model: null, effort: 'gone', permissionMode: null })
    const engine = createAntigravityChat(world.deps).open({ ...request({}), sessionId: ID, nativeId: AGY_ID, fresh: false }, sink().s)
    await vi.waitFor(() => { expect(state(engine).status).toBe('idle') })
    expect(agy.calls('session/set_config_option')).toEqual([])
    expect(state(engine)).toMatchObject({ error: null, live: [] })
  })

  it('says a conversation Apiary never ran may be open elsewhere, and only that one', async () => {
    const notes = async (ranIn: 'chat' | 'terminal' | null): Promise<string[]> => {
      const agy = new ScriptedAgy({
        'session/load': (m, a) => {
          a.say({ method: 'session/update', params: { sessionId: AGY_ID, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } } } })
          a.result(m, {})
        },
      })
      const world = antigravityDeps(agy)
      if (ranIn === 'terminal') world.ranInTerminal.add(ID)
      if (ranIn === 'chat') world.engines.set(ID, { needsLoad: true, model: null, effort: null, permissionMode: 'manual' })
      // What reading its transcript leaves behind, for a conversation found on disk.
      await world.journal.create({ sessionId: ID, cwd: CWD, title: null, startedAtMs: 0 })
      await world.journal.append(ID, [{ uuid: 'u', role: 'user', timestampMs: 1, isSidechain: false, blocks: [{ type: 'text', text: 'hi' }] }])
      const { engine } = await opened(world)
      await vi.waitFor(() => { expect(state(engine).status).toBe('idle') })
      return state(engine).live.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'recap' ? [b.text] : [])))
    }
    await expect(notes(null)).resolves.toEqual([OUTSIDE_CONVERSATION_TEXT])
    await expect(notes('chat')).resolves.toEqual([])
    await expect(notes('terminal')).resolves.toEqual([])
  })

  it('an unknown conversation with nothing in the journal starts afresh under a new id', async () => {
    const agy = new ScriptedAgy({
      'session/load': (m, a) => { a.error(m, -32002, 'not found') },
      'session/new': (m, a) => { a.result(m, { sessionId: 'new-id', configOptions: configOptions() }) },
    })
    const world = antigravityDeps(agy)
    const { engine, moved } = await opened(world)
    expect(moved).toEqual([[ID, 'new-id']])
    expect(engine.sessionId).toBe('new-id')
    expect(state(engine)).toMatchObject({ status: 'idle', previousSessionId: ID })
  })

  it('an unknown conversation with text in the journal says agy no longer has it', async () => {
    const agy = new ScriptedAgy({ 'session/load': (m, a) => { a.error(m, -32002, 'not found') } })
    const world = antigravityDeps(agy)
    await world.journal.create({ sessionId: ID, cwd: CWD, title: null, startedAtMs: 0 })
    await world.journal.append(ID, [{ uuid: 'u', role: 'user', timestampMs: 1, isSidechain: false, blocks: [{ type: 'text', text: 'hi' }] }])
    const { engine } = await opened(world)
    await vi.waitFor(() => { expect(state(engine).status).toBe('exited') })
    expect(state(engine).error).toMatch(/no longer has this conversation.*new session/i)
    expect(state(engine).errorCode).toBe('conversation-gone')
    expect(agy.calls('session/new')).toEqual([])
    expect(agy.stopped).toBe(true)
  })
})

describe('a turn', () => {
  it('a message mid-turn does not end the turn', async () => {
    const { engine, agy } = await created()
    engine.send('one')
    engine.send('two')
    await settle()
    agy.endTurn(0)
    await settle()
    expect(state(engine).status).toBe('busy')
    agy.endTurn(1)
    await settle()
    expect(state(engine)).toMatchObject({ status: 'idle', ended: { reason: 'done', error: null } })
  })

  it('writes finished items to the journal in order, and needs a load while it runs', async () => {
    const world = await created()
    const { engine, agy } = world
    engine.send('go')
    await settle()
    expect(world.engines.get(ID)?.needsLoad).toBe(true)
    agy.text('looking')
    agy.update(toolCall('in_progress'))
    agy.update(toolCall('completed', { rawOutput: 'ok' }))
    agy.text('done')
    agy.endTurn()
    await vi.waitFor(() => { expect(world.engines.get(ID)?.needsLoad).toBe(false) })
    const written = await world.written(CWD, ID)
    expect(written.map((m) => [m.role, m.blocks[0]?.type])).toEqual([
      ['user', 'text'], ['assistant', 'text'], ['assistant', 'tool_use'], ['user', 'tool_result'], ['assistant', 'text'],
    ])
  })

  it('an update for a call that is written already adds nothing, and holds nothing back', async () => {
    const { engine, agy, written } = await created()
    engine.send('go')
    await settle()
    agy.update(toolCall('in_progress'))
    agy.update(toolCall('completed', { rawOutput: 'ok' }))
    agy.update(toolCall('completed', { rawOutput: 'ok', title: 'touch x, done' }))
    agy.text('All done.')
    agy.update({ ...toolCall('in_progress'), toolCallId: 't2' })
    const kinds = async () => (await written(CWD, ID)).map((m) => m.blocks[0]?.type)
    // While the turn still runs.
    await vi.waitFor(async () => { expect(await kinds()).toEqual(['text', 'tool_use', 'tool_result', 'text']) })
    agy.endTurn()
    await vi.waitFor(async () => { expect(await kinds()).toEqual(['text', 'tool_use', 'tool_result', 'text', 'tool_use']) })
  })

  it('keeps agy\'s title in the journal', async () => {
    const world = await created()
    const setTitle = vi.spyOn(world.journal, 'setTitle')
    world.agy.update({ sessionUpdate: 'session_info_update', title: 'Say hi' })
    await settle()
    expect(setTitle).toHaveBeenCalledWith(ID, 'Say hi')
  })

  it('a failed prompt ends as quota when it names a limit', async () => {
    const agy = new ScriptedAgy({ 'session/prompt': (m, a) => { a.error(m, -32603, 'quota exceeded') } })
    const { engine } = await created(agy)
    engine.send('go')
    await settle()
    expect(state(engine)).toMatchObject({ status: 'idle', ended: { reason: 'quota', error: 'quota exceeded', resetsAtMs: null } })
  })

  it('the process ending closes the chat with a plain reason', async () => {
    const { engine, agy } = await created()
    engine.send('go')
    askPermission(agy)
    await settle()
    agy.die()
    await settle()
    expect(state(engine)).toMatchObject({ status: 'exited', permissions: [], error: 'agy stopped (code 1)', errorCode: null })
    expect(engine.running).toBe(false)
    expect(() => { engine.send('more') }).toThrow()
  })

  it('stopping the chat ends the process without an error', async () => {
    const { engine, agy } = await created()
    await engine.stop()
    expect(agy.stopped).toBe(true)
    expect(state(engine)).toMatchObject({ status: 'exited', error: null })
  })

  it('what agy lacks is not there, so it can be refused', async () => {
    const { engine } = await created()
    expect(['sendNow', 'stopTask', 'mcp'].filter((part) => part in engine)).toEqual([])
  })
})

describe('silence', () => {
  it('503 silence shows and clears', async () => {
    const { engine, agy } = await created()
    engine.send('go')
    await settle(19_000)
    expect(state(engine).quietSince).toBeNull()
    await settle(1_000)
    expect(state(engine).quietSince).not.toBeNull()
    agy.text('here')
    expect(state(engine).quietSince).toBeNull()
  })

  it('is never said while a tool runs or a card is open', async () => {
    const { engine, agy } = await created()
    engine.send('go')
    agy.update(toolCall('in_progress'))
    await settle(60_000)
    expect(state(engine).quietSince).toBeNull()
    agy.update(toolCall('completed'))
    askPermission(agy)
    await settle(60_000)
    expect(state(engine).quietSince).toBeNull()
  })

  it('stop during silence: the turn ends within 5 seconds, and the chat is opened again', async () => {
    const first = new ScriptedAgy()
    const second = new ScriptedAgy()
    const world = antigravityDeps(first, second)
    const pending = createAntigravityChat(world.deps).create?.(request(), sink().s, new AbortController().signal)
    await settle()
    const engine = await pending as ChatEngine
    engine.send('go')
    await settle(30_000)
    engine.interrupt()
    expect(first.calls('session/cancel')).toHaveLength(1)
    await settle(5_000)
    expect(state(engine)).toMatchObject({ status: 'idle', quietSince: null, ended: { reason: 'interrupted' } })
    expect(first.stopped).toBe(true)
    engine.send('again')
    await vi.waitFor(() => { expect(second.calls('session/prompt')).toHaveLength(1) })
    expect(second.calls('session/load')).toHaveLength(1)
    expect(state(engine).status).toBe('busy')
  })

  it('stopping the chat while it is opened again waits for the old process to end', async () => {
    const first = new ScriptedAgy()
    let ended = (): void => {}
    const old = first.process.stop.bind(first.process)
    first.process.stop = () => new Promise<void>((resolve) => { ended = () => { void old().then(resolve) } })
    const world = antigravityDeps(first, new ScriptedAgy())
    const pending = createAntigravityChat(world.deps).create?.(request(), sink().s, new AbortController().signal)
    await settle()
    const engine = await pending as ChatEngine
    engine.send('go')
    engine.interrupt()
    await settle(5_000)
    let stopped = false
    void engine.stop().then(() => { stopped = true })
    await settle()
    expect(stopped).toBe(false)
    ended()
    await settle()
    expect(stopped).toBe(true)
    expect(world.starts).toHaveLength(1)
  })

  it('a long load is given more time than a new conversation', async () => {
    const agy = new ScriptedAgy({ 'session/load': (m, a) => { setTimeout(() => { a.result(m, {}) }, 60_000) } })
    const world = antigravityDeps(agy)
    const engine = createAntigravityChat(world.deps).open({ ...request(), sessionId: ID, nativeId: AGY_ID, fresh: false }, sink().s)
    await vi.waitFor(() => { expect(agy.calls('session/load')).toHaveLength(1) })
    await settle(61_000)
    await vi.waitFor(() => { expect(state(engine).status).toBe('idle') })
  })

  it('stop with a card open closes it as cancelled, and an answering agy keeps its process', async () => {
    const { engine, agy } = await created()
    engine.send('go')
    askPermission(agy)
    await settle()
    engine.interrupt()
    await settle()
    expect(state(engine).permissions).toEqual([])
    expect(agy.answerTo('1')?.result).toEqual({ outcome: { outcome: 'cancelled' } })
    agy.endTurn(0, 'cancelled')
    await settle(10_000)
    expect(state(engine)).toMatchObject({ status: 'idle', ended: { reason: 'interrupted' } })
    expect(agy.stopped).toBe(false)
  })
})

describe('permission', () => {
  async function asked(options?: { optionId: string; kind: string; name?: string }[]) {
    const world = await created()
    world.engine.send('go')
    askPermission(world.agy, options)
    await settle()
    const card = state(world.engine).permissions[0]
    if (card === undefined) throw new Error('no card')
    return { ...world, card }
  }

  it('a denied turn ends as denied, and no "Always allow" is offered', async () => {
    const { engine, agy, card } = await asked()
    expect(card).toMatchObject({ toolName: 'Bash', canAlwaysAllow: false })
    engine.respond(card.requestId, { behavior: 'deny' })
    await settle()
    expect(agy.answerTo('1')?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })
    agy.endTurn()
    await settle()
    expect(state(engine).ended?.reason).toBe('denied')
  })

  it('shows agy\'s own choices when two of them do the same, and sends back the chosen one', async () => {
    const { engine, agy, card } = await asked([
      { optionId: 'a1', kind: 'allow_once', name: 'Allow' }, { optionId: 'a2', kind: 'allow_once', name: 'Allow with the network' }, { optionId: 'no', kind: 'reject_once', name: 'Deny' },
    ])
    expect(card.options).toEqual([
      { id: 'a1', kind: 'allow-once', label: 'Allow' }, { id: 'a2', kind: 'allow-once', label: 'Allow with the network' }, { id: 'no', kind: 'reject-once', label: 'Deny' },
    ])
    expect(() => { engine.respond(card.requestId, { behavior: 'choose', optionId: 'other' }) }).toThrow('not offered')
    engine.respond(card.requestId, { behavior: 'choose', optionId: 'a2' })
    await settle()
    expect(agy.answerTo('1')?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'a2' } })
    agy.endTurn()
    await settle()
    expect(state(engine).ended?.reason).toBe('done')
  })

  it('a chosen refusal ends the turn as denied, as a plain No does', async () => {
    const { engine, agy, card } = await asked([{ optionId: 'n1', kind: 'reject_once', name: 'Deny' }, { optionId: 'x', kind: 'something_new', name: 'Ask me later' }])
    expect(card.options?.map((o) => o.kind)).toEqual(['reject-once', 'unknown'])
    engine.respond(card.requestId, { behavior: 'choose', optionId: 'n1' })
    agy.endTurn()
    await settle()
    expect(state(engine).ended?.reason).toBe('denied')
  })

  it('keeps Apiary\'s three buttons while each kind is there once', async () => {
    const { card } = await asked([{ optionId: 'a', kind: 'allow_once' }, { optionId: 'aa', kind: 'allow_always' }, { optionId: 'no', kind: 'reject_once' }])
    expect(card).toMatchObject({ canAlwaysAllow: true })
    expect(card.options).toBeUndefined()
  })

  it('never answers wider than the button: a card without that option stays and says so', async () => {
    const { engine, agy, card } = await asked([{ optionId: 'aa', kind: 'allow_always' }])
    engine.respond(card.requestId, { behavior: 'allow' })
    await settle()
    expect(agy.answerTo('1')).toBeUndefined()
    expect(state(engine).permissions[0]?.description).toMatch(/no .*once/i)
  })
})

describe('questions', () => {
  const question = (properties: Record<string, unknown>) => ({
    id: '9', method: 'elicitation/create', params: { message: 'The agent has a question.', requestedSchema: { type: 'object', properties } },
  })
  const colour = {
    q1: { type: 'string', title: 'Red or blue?', oneOf: [{ const: '1', title: 'red' }, { const: '2', title: 'blue' }] },
    q1_other: { type: 'string', title: 'Other' },
  }

  it.each([['blue', { q1: '2' }], ['green', { q1_other: 'green' }]])('%s reaches agy in its own fields', async (answer, content) => {
    const { engine, agy } = await created()
    engine.send('go')
    agy.say(question(colour))
    await settle()
    const card = state(engine).permissions[0]
    expect(card?.toolName).toBe(ASK_USER_QUESTION)
    engine.respond(card?.requestId ?? '', { behavior: 'allow', answers: { 'Red or blue?': answer } })
    await settle()
    expect(agy.answerTo('9')?.result).toEqual({ action: 'accept', content })
  })

  it('plain text fields are a form', async () => {
    const { engine, agy } = await created()
    engine.send('go')
    agy.say(question({ name: { type: 'string', title: 'Name' } }))
    await settle()
    const form = state(engine).elicitations[0]
    engine.answerElicitation(form?.requestId ?? '', { action: 'accept', content: { name: 'Ada' } })
    await settle()
    expect(agy.answerTo('9')?.result).toEqual({ action: 'accept', content: { name: 'Ada' } })
  })

  it('a richer form is declined and shown in the chat', async () => {
    const { engine, agy } = await created()
    engine.send('go')
    agy.say(question({ n: { type: 'number', title: 'How many' } }))
    await settle()
    expect(agy.answerTo('9')?.result).toEqual({ action: 'decline' })
    expect(JSON.stringify(state(engine).live)).toContain('How many')
  })

  it('answers another request "method not found"', async () => {
    const { agy } = await created()
    agy.say({ id: '5', method: 'something/else', params: {} })
    await settle()
    expect((agy.answerTo('5') as Message & { error: { code: number } }).error.code).toBe(-32601)
  })
})
