/** What an agent may say of itself that Antigravity does not need: each on Antigravity's own words, so only that differs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatRetry } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { createAcpChat } from '../../../src/main/providers/acp/acpChat'
import { createAcpConversations } from '../../../src/main/providers/acp/acpConversations'
import { AcpUpdates } from '../../../src/main/providers/acp/acpEvents'
import type { AcpAsk, AcpDialect } from '../../../src/main/providers/acp/dialect'
import { agyWords, antigravityDialect } from '../../../src/main/providers/antigravity/dialect'
import { ShortLivedRuns } from '../../../src/main/providers/program/shortLivedRuns'
import type { ChatEngine } from '../../../src/main/providers/types'
import { must } from '../../fixtures/must'
import { AGY_ID, antigravityDeps, ScriptedAgy } from '../../fixtures/scriptedAgy'

const sink = { changed: () => {}, moved: () => {} }
const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

async function chatOf(over: Partial<AcpDialect>, ...agys: [ScriptedAgy, ...ScriptedAgy[]]) {
  const world = antigravityDeps(...agys)
  const create = must(createAcpChat({ ...antigravityDialect, ...over }, world.deps).create, 'create')
  const pending = create({ cwd: '/work', account: null, policy: null, extra: null, options: {}, forkOf: null, named: asSessionId }, sink, new AbortController().signal)
  await settle()
  return { ...world, engine: await pending }
}

const prompts = (agy: ScriptedAgy): unknown[] => agy.calls('session/prompt').map((m) => (m.params?.prompt as { text: string }[])[0]?.text)
const waiting = (engine: ChatEngine): string[] => engine.current.queued.map((q) => q.text)
const ask = (agy: ScriptedAgy, id: string): void => {
  agy.say({ id, method: 'session/request_permission', params: {
    sessionId: AGY_ID, toolCall: { toolCallId: id, title: 'touch x' }, options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }],
  } })
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('an agent that takes one prompt at a time', () => {
  it('is sent the next once a turn has ended, in order; until then it shows as queued', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf({ midTurn: 'wait' }, agy)
    for (const text of ['one', 'two', 'three']) engine.send(text)
    await settle()
    expect(prompts(agy)).toEqual(['one'])
    expect(waiting(engine)).toEqual(['two', 'three'])
    agy.endTurn(0)
    await settle()
    expect(prompts(agy)).toEqual(['one', 'two'])
    expect(waiting(engine)).toEqual(['three'])
    expect(engine.current.status).toBe('busy')
    agy.endTurn(1)
    await settle()
    agy.endTurn(2)
    await settle()
    expect(prompts(agy)).toEqual(['one', 'two', 'three'])
    expect(engine.current).toMatchObject({ status: 'idle', queued: [] })
  })
})

describe('an agent that takes a permission mode only when it starts', () => {
  it('is started again in the new one, goes on without a replay, and misses no message', async () => {
    const [first, second] = [new ScriptedAgy(), new ScriptedAgy({ 'session/resume': (m, a) => { a.result(m, {}) } })]
    const { engine, starts } = await chatOf({ modeChange: 'restart' }, first, second)
    engine.setPermissionMode('plan')
    engine.send('go')
    await settle()
    expect(first.stopped).toBe(true)
    expect(starts.map((s) => s.mode)).toEqual(['manual', 'plan'])
    expect(second.calls('session/resume')[0]?.params).toEqual({ sessionId: AGY_ID, cwd: '/work', mcpServers: [] })
    expect(second.calls('session/load')).toEqual([])
    expect(prompts(first)).toEqual([])
    expect(prompts(second)).toEqual(['go'])
    expect(engine.current).toMatchObject({ status: 'busy', permissionMode: 'plan', queued: [] })
  })

  it('finishes its turn first, in the old mode, and the chat says so; nothing more is sent in the old one', async () => {
    const [first, second] = [new ScriptedAgy(), new ScriptedAgy({ 'session/resume': (m, a) => { a.result(m, {}) } })]
    const { engine } = await chatOf({ modeChange: 'restart' }, first, second)
    engine.send('one')
    engine.setPermissionMode('plan')
    engine.send('two')
    await settle()
    expect(first.stopped).toBe(false)
    expect(engine.current.permissionMode).toBe('manual')
    expect(JSON.stringify(engine.current.live)).toContain('when this turn has ended')
    expect(prompts(first)).toEqual(['one'])
    first.endTurn()
    await settle()
    expect(first.stopped).toBe(true)
    expect(prompts(second)).toEqual(['two'])
    expect(engine.current.permissionMode).toBe('plan')
  })

  it('loads a conversation that it cannot resume', async () => {
    const second = new ScriptedAgy({ 'session/resume': (m, a) => { a.error(m, -32002, 'not found') } })
    const { engine } = await chatOf({ modeChange: 'restart' }, new ScriptedAgy(), second)
    engine.setPermissionMode('plan')
    await settle()
    await vi.waitFor(() => { expect(engine.current.permissionMode).toBe('plan') })
    expect(second.calls('session/load')).toHaveLength(1)
    expect(engine.current.status).toBe('idle')
  })

  it('is left alone when the mode is changed back before the turn ends', async () => {
    const first = new ScriptedAgy()
    const { engine } = await chatOf({ modeChange: 'restart' }, first)
    engine.send('one')
    engine.setPermissionMode('plan')
    engine.setPermissionMode('manual')
    first.endTurn()
    await settle()
    expect(first.stopped).toBe(false)
  })
})

describe('a question from work that goes on after the turn', () => {
  const background: Partial<AcpDialect> = {
    permission: (params) => ({ ...antigravityDialect.permission(params), background: true }),
  }

  it('stays when the turn ends, and its answer reaches the agent', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf(background, agy)
    engine.send('go')
    ask(agy, '1')
    await settle()
    agy.endTurn()
    await settle()
    expect(engine.current).toMatchObject({ status: 'idle', permissions: [{ description: 'touch x' }], ended: { reason: 'done' } })
    engine.respond(engine.current.permissions[0]?.requestId ?? '', { behavior: 'allow' })
    // Gone at once: that is how whoever answered knows that the answer was taken.
    expect(engine.current.permissions).toEqual([])
    await settle()
    expect(agy.answerTo('1')?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } })
  })

  it('is asked after it too, and a no is not the end of the next turn', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf(background, agy)
    ask(agy, '1')
    await settle()
    engine.send('go')
    await settle()
    engine.respond(engine.current.permissions[0]?.requestId ?? '', { behavior: 'deny' })
    agy.endTurn()
    await settle()
    expect(agy.answerTo('1')?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } })
    expect(engine.current.ended?.reason).toBe('done')
  })

  it('stays when the agent has no such answer', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf({ permission: (params) => ({ ...must(background.permission, 'permission')(params), reply: () => ({ problem: 'No way to do that' }) }) as AcpAsk }, agy)
    ask(agy, '1')
    await settle()
    engine.respond(engine.current.permissions[0]?.requestId ?? '', { behavior: 'allow' })
    expect(engine.current.permissions).toMatchObject([{ description: 'No way to do that' }])
    await settle()
    expect(agy.answerTo('1')).toBeUndefined()
  })

  it('is closed as cancelled when the person stops the turn', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf(background, agy)
    engine.send('go')
    ask(agy, '1')
    await settle()
    engine.interrupt()
    await settle()
    expect(agy.answerTo('1')?.result).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(engine.current.permissions).toEqual([])
  })
})

describe('a reader with more to say', () => {
  class Telling extends AcpUpdates {
    override retry: ChatRetry | null = null
    private notes: string[] = []
    override takeNotes(): string[] { return this.notes.splice(0) }
    override update(update: unknown) {
      const { note, retry } = update as { note?: string; retry?: ChatRetry | null }
      if (note !== undefined) this.notes.push(note)
      if (retry !== undefined) this.retry = retry
      return []
    }
  }
  const telling: Partial<AcpDialect> = { reader: (deps) => new Telling(deps, agyWords) }

  it('has its notes in the chat', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf(telling, agy)
    engine.send('go')
    agy.update({ note: 'It sent something Apiary cannot read.' })
    await settle()
    expect(engine.current.live.at(-1)?.blocks).toEqual([{ type: 'text', text: 'It sent something Apiary cannot read.' }])
  })

  it('has its wait for another try shown, and is quiet only when that try is late too', async () => {
    const agy = new ScriptedAgy()
    const { engine } = await chatOf(telling, agy)
    engine.send('go')
    const retry = { nextAtMs: Date.now() + 60_000, reason: 'Rate limit exceeded' }
    agy.update({ retry })
    await settle()
    expect(engine.current.retry).toEqual(retry)
    await settle(70_000)
    expect(engine.current.quietSince).toBeNull()
    await settle(15_000)
    expect(engine.current.quietSince).not.toBeNull()
    agy.update({ retry: null })
    await settle()
    expect(engine.current).toMatchObject({ retry: null, quietSince: null, status: 'busy' })
  })

  it('is told the conversation\'s id once the agent has given one', async () => {
    const ids: string[] = []
    const agy = new ScriptedAgy()
    const { engine } = await chatOf({ reader: (deps) => { ids.push(deps.nativeId()); return new AcpUpdates(deps, agyWords) } }, agy)
    engine.send('go')
    agy.endTurn()
    await settle()
    expect(ids).toEqual(['', AGY_ID])
  })
})

describe('an agent whose models each have a sign-in of their own', () => {
  const failed = { reason: 'failed' as const, error: 'Sign in to this model\'s provider, or choose another model.', resetsAtMs: null }
  const perModel: Partial<AcpDialect> = { signIn: 'model', signedOutText: failed.error, errorEnd: () => failed }

  it('loses only the turn to one that is not signed in, and goes on with another model', async () => {
    const agy = new ScriptedAgy({ 'session/prompt': (m, a) => { if (a.calls('session/prompt').length === 1) a.error(m, -32000, 'authentication required'); else a.result(m, { stopReason: 'end_turn' }) } })
    const { engine, reports } = await chatOf(perModel, agy)
    engine.send('one')
    await settle()
    expect(engine.current).toMatchObject({ status: 'idle', error: null, ended: failed })
    expect(agy.stopped).toBe(false)
    engine.setModel('gemini-b')
    engine.send('two')
    await settle()
    expect(engine.current).toMatchObject({ status: 'idle', model: 'gemini-b', ended: { reason: 'done' } })
    expect(reports).not.toContainEqual({ readiness: 'signed-out' })
  })

  it('is not called signed out by a start that needed one either', async () => {
    const world = antigravityDeps(new ScriptedAgy({ 'session/new': (m, a) => { a.error(m, -32000, 'authentication required') } }))
    const start = createAcpChat({ ...antigravityDialect, ...perModel }, world.deps)
      .create?.({ cwd: '/work', account: null, policy: null, extra: null, options: {}, forkOf: null, named: asSessionId }, sink, new AbortController().signal)
    const said = start?.catch((e: unknown) => String(e))
    await settle()
    await expect(said).resolves.toContain(failed.error)
    expect(world.reports).not.toContainEqual({ readiness: 'signed-out' })
  })
})

it('an agent is told what more its reader takes, when it is greeted', async () => {
  const agy = new ScriptedAgy()
  await chatOf({ offers: { session: { compaction: {} } } }, agy)
  expect(agy.calls('initialize')[0]?.params?.clientCapabilities).toEqual({ elicitation: { form: {} }, session: { compaction: {} } })
})

it('a conversation listed under the agent\'s stand-in for a title has none', async () => {
  const sessions = ['New one 7', 'Fix the tests'].map((title, i) => ({ sessionId: String(i), cwd: '/work', title }))
  const world = antigravityDeps(new ScriptedAgy({ 'session/list': (m, a) => { a.result(m, { sessions }) } }))
  const conversations = createAcpConversations({ ...antigravityDialect, untitled: /^New one \d$/ }, { ...world.deps, shortLived: new ShortLivedRuns(), isOn: () => true })
  const listed = conversations.list()
  await settle()
  expect((await listed).map((c) => c.title)).toEqual([null, 'Fix the tests'])
})
