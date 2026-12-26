import { homedir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { createAntigravityChat } from '../../../src/main/providers/antigravity/chat'
import { createAntigravityConversations } from '../../../src/main/providers/antigravity/conversations'
import { ShortLivedAgy } from '../../../src/main/providers/antigravity/shortLived'
import { AGY_ID, antigravityDeps, ScriptedAgy } from '../../fixtures/scriptedAgy'

const ID = asSessionId(AGY_ID)
const CWD = '/lab/ws'

/** A load answered with the recording's replay, then its result. */
const loading = (sample: string): ScriptedAgy => new ScriptedAgy({ 'session/load': (m, agy) => { agy.replay(sample); agy.result(m, {}) } })

function conversations(agy: ScriptedAgy, on = true) {
  const world = antigravityDeps(agy)
  return { ...world, conversations: createAntigravityConversations({ ...world.deps, isOn: () => on, shortLived: new ShortLivedAgy() }) }
}

describe('agy\'s conversations', () => {
  it('are not looked for while the provider is off', async () => {
    const { conversations: off, starts } = conversations(new ScriptedAgy(), false)
    await expect(off.list()).resolves.toEqual([])
    await expect(off.load(ID, CWD)).rejects.toThrow()
    expect(starts).toEqual([])
  })

  it('are listed by a process that is ended afterwards', async () => {
    const agy = new ScriptedAgy({
      'session/list': (m, a) => { a.result(m, { sessions: [{ sessionId: AGY_ID, cwd: CWD, title: 'Hello', updatedAt: '2026-12-23T09:08:23Z' }] }) },
    })
    const world = conversations(agy)
    await expect(world.conversations.list()).resolves.toEqual([
      { sessionId: ID, cwd: CWD, title: 'Hello', updatedAtMs: Date.parse('2026-12-23T09:08:23Z') },
    ])
    expect(agy.stopped).toBe(true)
  })

  it('load as whole messages with no times', async () => {
    const agy = loading('load-after-lost-turn')
    const world = conversations(agy)
    const messages = await world.conversations.load(ID, CWD)
    expect(messages.every((m) => m.timestampMs === null)).toBe(true)
    expect(messages.slice(0, 4).map((m) => [m.role, m.blocks[0]?.type])).toEqual([
      ['user', 'text'], ['assistant', 'tool_use'], ['user', 'tool_result'], ['assistant', 'text'],
    ])
    expect(new Set(messages.map((m) => m.uuid)).size).toBe(messages.length)
    expect(agy.stopped).toBe(true)
  })

  it('load from a folder that always exists, naming the conversation\'s own, which may be gone', async () => {
    const agy = loading('load-after-lost-turn')
    const world = conversations(agy)
    await world.conversations.load(ID, CWD)
    expect(world.starts.map((s) => s.cwd)).toEqual([homedir()])
    expect(agy.calls('session/load')[0]?.params).toMatchObject({ cwd: CWD })
  })

  it('end their process when the load fails', async () => {
    const agy = new ScriptedAgy({ 'session/load': (m, a) => { a.error(m, -32002, 'not found') } })
    const world = conversations(agy)
    await expect(world.conversations.load(ID, CWD)).rejects.toThrow('not found')
    expect(agy.stopped).toBe(true)
  })

  it('a load after a lost turn keeps it in the journal, and the chat says so', async () => {
    const world = antigravityDeps(loading('load-after-lost-turn'))
    await world.journal.create({ sessionId: ID, cwd: CWD, title: null, startedAtMs: 0 })
    await world.journal.append(ID, [
      { uuid: 'u1', role: 'user', timestampMs: 1, isSidechain: false, blocks: [{ type: 'text', text: 'Create file hello.txt containing hi. Then stop, no commentary.' }] },
      { uuid: 'u2', role: 'user', timestampMs: 2, isSidechain: false, blocks: [{ type: 'text', text: 'a turn agy lost' }] },
    ])
    const engine = createAntigravityChat(world.deps).open(
      { sessionId: ID, fresh: false, forkOf: null, cwd: CWD, account: null, policy: null, extra: null, options: {} },
      { changed: () => {}, moved: () => {} },
    )
    await expect.poll(() => engine.current.status).toBe('idle')
    const written = (await world.written(CWD, ID)).map((m) => JSON.stringify(m.blocks))
    expect(written[1]).toBe(JSON.stringify([{ type: 'text', text: 'a turn agy lost' }]))
    expect(written.filter((m) => m.includes('Create file hello.txt containing hi. Then stop'))).toHaveLength(1)
    expect(written.length).toBeGreaterThan(2)
    expect(engine.current.live.at(-1)?.blocks).toMatchObject([{ type: 'recap', text: expect.stringContaining('no record') as string }])
    expect(world.engines.get(ID)?.needsLoad).toBe(false)
    await engine.stop()
  })

  it('a load that agrees with the journal adds no line', async () => {
    const world = antigravityDeps(loading('load-after-lost-turn'))
    const engine = createAntigravityChat(world.deps).open(
      { sessionId: ID, fresh: false, forkOf: null, cwd: CWD, account: null, policy: null, extra: null, options: {} },
      { changed: () => {}, moved: () => {} },
    )
    await expect.poll(() => engine.current.status).toBe('idle')
    expect(engine.current.live).toEqual([])
    await engine.stop()
  })
})
