/** What only Codex's chat does; what every agent's must do is in `tests/conformance`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { createCodexChat } from '../../../../src/main/providers/codex/chat'
import type { CodexChatDeps } from '../../../../src/main/providers/codex/engine'
import type { ChatOptions, ChatSink } from '../../../../src/main/providers/types'
import { must } from '../../../fixtures/must'
import { antigravityDeps } from '../../../fixtures/scriptedAgy'
import { GREETING, scriptedServer, type Answer, type ScriptedServer } from '../../../providers/codex/scripted'

const THREAD = '0199a213-81c0-7800-8aa1-bbab2a035a53'
const ID = asSessionId(THREAD)
const CWD = '/work'
const sink: ChatSink = { changed: () => {}, moved: () => {} }

const took = (over: Record<string, unknown> = {}): Answer =>
  ({ result: { thread: { id: THREAD }, model: 'gpt-a', reasoningEffort: 'medium', approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: { type: 'workspaceWrite' }, ...over } })
const EDITS = { approvalPolicy: 'on-request' }
const refuses = (code: number, message: string): Answer => ({ error: { code, message } })
const model = (name: string, efforts: string[]) =>
  ({ model: name, displayName: name.toUpperCase(), hidden: false, defaultReasoningEffort: efforts[0], supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort })) })
const NO_RETIRED_POLICY = refuses(-32602, '`approvalPolicy = "untrusted"` is no longer supported')

const server = (answers: Record<string, readonly Answer[]> = {}): ScriptedServer => scriptedServer({
  'account/read': [{ result: { account: { type: 'chatgpt' }, requiresOpenaiAuth: true } }],
  'thread/start': [took()], 'thread/resume': [took()], 'thread/turns/list': [{ result: { data: [], nextCursor: null } }],
  'model/list': [{ result: { data: [model('gpt-a', ['medium', 'high']), model('gpt-b', ['low'])], nextCursor: null } }],
  'turn/start': [{ result: { turn: { id: 'turn-1' } } }], 'turn/interrupt': [{ result: {} }], 'turn/steer': [{ result: { turnId: 'turn-1' } }],
  ...answers,
})

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

function worldOf(...servers: ScriptedServer[]) {
  const base = antigravityDeps()
  let started = 0
  const deps: CodexChatDeps = { ...base.deps, unsaid: new Set(), start: () => must(servers[started++], 'a server') }
  const request = (options: ChatOptions) => ({ cwd: CWD, account: null, policy: null, extra: null, options, forkOf: null, named: asSessionId })
  const chat = createCodexChat(deps)
  return {
    ...base,
    create: (options: ChatOptions = {}) => must(chat.create, 'create')(request(options), sink, new AbortController().signal),
    open: async (options: ChatOptions = {}) => {
      const engine = chat.open({ ...request(options), sessionId: ID, nativeId: THREAD, fresh: false }, sink)
      await vi.waitFor(() => { expect(engine.current.status).not.toBe('starting') })
      return engine
    },
  }
}

async function chatting(codex = server(), options: ChatOptions = {}, ...later: ScriptedServer[]) {
  const world = worldOf(codex, ...later)
  const engine = await world.create(options)
  await settle()
  return { ...world, codex, engine }
}

const notify = (codex: ScriptedServer, method: string, params: Record<string, unknown> = {}): void => { codex.hear({ method, params: { threadId: THREAD, ...params } }) }
const endTurn = async (codex: ScriptedServer, status = 'completed'): Promise<void> => { notify(codex, 'turn/completed', { turn: { id: 'turn-1', items: [], status, error: null } }); await settle() }
/** A command the person is asked about, as request 7. */
const askLeave = (codex: ScriptedServer, more: Record<string, unknown> = {}): void => {
  codex.hear({ id: 7, method: 'item/commandExecution/requestApproval', params: { kind: 'command', threadId: THREAD, turnId: 'turn-1', itemId: 'c1', startedAtMs: 1, command: 'rm -r nest', cwd: CWD, reason: null, ...more } })
}
const said = (state: ChatState): string => JSON.stringify(state.live)
const inputs = (codex: ScriptedServer, method: string): string[] => codex.asked(method).map((m) => (m.params?.input as { text: string }[])[0]?.text ?? '')

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('an answer to a card', () => {
  async function asked(more: Record<string, unknown> = {}, answers: Record<string, readonly Answer[]> = {}) {
    const world = await chatting(server(answers))
    world.engine.send('Tidy up')
    await settle()
    askLeave(world.codex, more)
    return { ...world, card: must(world.engine.current.permissions[0], 'a card') }
  }

  it('that Codex was given takes the card off before the call returns', async () => {
    const { engine, codex, card } = await asked()
    engine.respond(card.requestId, { behavior: 'choose', optionId: 'accept' })
    expect(engine.current.permissions).toEqual([])
    await settle()
    expect(codex.answerTo(7)).toEqual({ id: 7, result: { decision: 'accept' } })
  })

  it('that Codex would not take is refused with the reason, and the card stays', async () => {
    const { engine, codex, card } = await asked({ availableDecisions: ['accept'] })
    expect(() => { engine.respond(card.requestId, { behavior: 'deny' }) }).toThrow('Codex offered no way to refuse this')
    expect(engine.current.permissions).toEqual([card])
    await settle()
    expect(codex.answerTo(7)).toBeUndefined()
  })

  it('with words tells them to the turn that is running, once', async () => {
    const { engine, codex, card } = await asked()
    engine.respond(card.requestId, { behavior: 'deny', message: 'Keep the nest' })
    await settle()
    expect(codex.answerTo(7)).toMatchObject({ result: { decision: 'decline' } })
    expect(codex.asked('turn/steer').map((m) => m.params)).toEqual([{ threadId: THREAD, expectedTurnId: 'turn-1', input: [{ type: 'text', text: 'Keep the nest' }] }])
    expect(said(engine.current).match(/Keep the nest/g)).toHaveLength(1)
    await endTurn(codex)
    expect(inputs(codex, 'turn/start')).toEqual(['Tidy up'])
  })

  it('with words the turn ended before hearing makes them the next message', async () => {
    const { engine, codex, card } = await asked({}, { 'turn/steer': [refuses(-32600, 'no active turn to steer')] })
    engine.respond(card.requestId, { behavior: 'deny', message: 'Keep the nest' })
    await settle()
    await endTurn(codex)
    expect(inputs(codex, 'turn/start')).toEqual(['Tidy up', 'Keep the nest'])
  })
})

describe('the freedom a chat starts with', () => {
  it.each([
    ['more than was asked', took(EDITS), 'would have run in “Edit automatically” instead of “Manual”'],
    ['a kind with no name', took({ sandbox: { type: 'dangerFullAccess' } }), 'would have run in a way Apiary has no name for instead of “Manual”'],
  ])('%s stops the start, and says why', async (_, answer, why) => {
    const codex = server({ 'thread/start': [answer] })
    await expect(worldOf(codex).create()).rejects.toThrow(why)
    expect(codex.stopped).toBe(true)
    expect(codex.asked('turn/start')).toEqual([])
  })

  it('less than was asked is what the chat shows', async () => {
    const { engine } = await chatting(server(), { permissionMode: 'auto' })
    expect(engine.current).toMatchObject({ status: 'idle', permissionMode: 'manual', model: 'gpt-a', effort: 'medium' })
  })

  it('once Codex has no Manual, a chat nobody chose it for goes on in the next one, saying so, and it is offered no more', async () => {
    const { engine, codex, reports } = await chatting(server({ 'thread/start': [NO_RETIRED_POLICY, took(EDITS)] }))
    expect(engine.current).toMatchObject({ status: 'idle', permissionMode: 'acceptEdits' })
    expect(said(engine.current)).toContain('Codex no longer has “Manual”')
    expect(codex.asked('thread/start')).toHaveLength(2)
    expect(reports.flatMap((r) => r.capabilities?.chat?.permissionModes ?? [])).toEqual(['acceptEdits', 'auto'])
  })

  it('once Codex has no Manual, a chat that was in it is not opened in another', async () => {
    const chosen = server({ 'thread/start': [NO_RETIRED_POLICY] })
    await expect(worldOf(chosen).create({ permissionMode: 'manual' })).rejects.toThrow('no longer has “Manual”, so the chat was stopped')
    expect(chosen.asked('thread/start')).toHaveLength(1)

    const world = worldOf(server({ 'thread/resume': [NO_RETIRED_POLICY] }))
    world.engines.set(ID, { needsLoad: false, model: null, effort: null, permissionMode: 'manual' })
    expect((await world.open()).current).toMatchObject({ status: 'exited', error: expect.stringContaining('no longer has “Manual”') as string })
  })
})

describe('a chat that cannot start says why', () => {
  it('a conversation another program is writing', async () => {
    const engine = await worldOf(server({ 'thread/resume': [refuses(-32600, `thread ${THREAD} already has an active writer`)] })).open()
    expect(engine.current).toMatchObject({ status: 'exited', error: 'This conversation is open in another Codex. Close it there, then open it here again.' })
  })

  it('nobody is signed in', async () => {
    const codex = server({ 'account/read': [{ result: { account: null, requiresOpenaiAuth: true } }] })
    const world = worldOf(codex)
    await expect(world.create()).rejects.toThrow('Codex is signed out')
    expect(world.reports).toContainEqual({ readiness: 'signed-out' })
    expect(codex.asked('thread/start')).toEqual([])
  })

  it('a Codex that is too old', async () => {
    const world = worldOf(server({ initialize: [{ result: { ...GREETING, userAgent: 'apiary/0.179.3 (Mac OS 27.3.0; arm64) unknown' } }] }))
    await expect(world.create()).rejects.toThrow('Codex 0.179.3 is too old: Apiary needs 0.180.0 or later. Update Codex the way you installed it')
    expect(world.reports).toContainEqual({ readiness: 'too-old' })
  })
})

describe('a choice', () => {
  it('goes with the next message, and one made during a turn is shown once that is over', async () => {
    const { engine, codex, engines } = await chatting()
    engine.setEffort('high')
    expect(engine.current.effort).toBe('high')
    expect(codex.asked('turn/start')).toEqual([])
    engine.send('One')
    await settle()
    engine.setPermissionMode('auto')
    expect(engine.current.permissionMode).toBe('manual')
    expect(said(engine.current)).toContain('“Auto” applies from your next message.')
    await endTurn(codex)
    expect(engine.current.permissionMode).toBe('auto')
    engine.send('Two')
    await settle()
    expect(codex.asked('turn/start').map((m) => m.params)).toMatchObject([
      { effort: 'high', approvalPolicy: 'untrusted', approvalsReviewer: 'user' }, { effort: 'high', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
    ])
    expect(engines.get(ID)).toMatchObject({ effort: 'high', permissionMode: 'auto' })
  })

  it('of a model without the effort in use takes the effort that model starts with', async () => {
    const { engine } = await chatting()
    engine.setEffort('high')
    engine.setModel('gpt-b')
    expect(engine.current).toMatchObject({ model: 'gpt-b', effort: 'low' })
  })
})

describe('a turn', () => {
  it('Codex did not take ends as failed, and the message that waited is sent', async () => {
    const { engine, codex } = await chatting(server({ 'turn/start': [refuses(-32600, 'model is not available'), { result: { turn: { id: 'turn-1' } } }] }))
    engine.send('One')
    engine.send('Two')
    expect(engine.current.queued.map((q) => q.text)).toEqual(['Two'])
    await settle()
    expect(said(engine.current)).toContain('Two')
    expect(inputs(codex, 'turn/start')).toEqual(['One', 'Two'])
    await endTurn(codex)
    expect(engine.current).toMatchObject({ status: 'idle', queued: [] })
  })

  it('in which nothing is heard for a while is said to be quiet, until something is', async () => {
    const { engine, codex } = await chatting()
    engine.send('One')
    await settle(20_000)
    expect(engine.current.quietSince).not.toBeNull()
    notify(codex, 'item/agentMessage/delta', { turnId: 'turn-1', itemId: 'm1', delta: 'Here' })
    expect(engine.current.quietSince).toBeNull()
  })

  it('that does not stop when told to is ended with its program, and the chat goes on in a new one', async () => {
    const next = server()
    const { engine, codex } = await chatting(server(), {}, next)
    engine.send('One')
    await settle()
    engine.interrupt()
    engine.interrupt()
    engine.send('Two')
    await settle(4_999)
    expect(codex.asked('turn/interrupt')).toHaveLength(1)
    expect(engine.current.status).toBe('busy')
    await settle(1)
    // Reads the journal from the disk.
    await vi.waitFor(() => { expect(inputs(next, 'turn/start')).toEqual(['Two']) })
    expect(codex.stopped).toBe(true)
    expect(next.asked('thread/resume')[0]?.params).toMatchObject({ threadId: THREAD, approvalPolicy: 'untrusted', approvalsReviewer: 'user' })
    notify(codex, 'item/agentMessage/delta', { turnId: 'turn-1', itemId: 'm1', delta: 'Too late' })
    expect(JSON.stringify(engine.current)).not.toContain('Too late')
  })

  it('stopped before Codex has said which it is, is stopped as soon as it has', async () => {
    const { engine, codex } = await chatting(server({ 'turn/start': [] }))
    engine.send('One')
    engine.interrupt()
    await settle()
    expect(codex.asked('turn/interrupt')).toEqual([])
    notify(codex, 'turn/started', { turn: { id: 'turn-1', status: 'inProgress', items: [], error: null } })
    await settle()
    expect(codex.asked('turn/interrupt').map((m) => m.params)).toEqual([{ threadId: THREAD, turnId: 'turn-1' }])
    await endTurn(codex, 'interrupted')
    expect(engine.current).toMatchObject({ status: 'idle', ended: { reason: 'interrupted' } })
  })
})
