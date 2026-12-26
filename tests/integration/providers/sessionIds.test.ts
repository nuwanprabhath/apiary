/** Conversations whose own ids are not Apiary's to use as they are: not UUIDs, or already another agent's. */
import { afterEach, describe, expect, it, vi } from 'vitest'
// First: it adds an agent to lists that src/ reads as it loads.
import { ECHO } from '../../fixtures/echoProvider'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { log } from '../../../src/main/log/logger'
import type { ProviderKit } from '../../conformance/kit'
import { inWorld, type ConformanceWorld } from '../../conformance/world'
import { must } from '../../fixtures/must'
import { echoKit } from '../../providers/echo/kit'

const SHARED = 'aaaaaaaa-0000-4000-8000-000000000001'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** An agent that keeps one conversation per id, whose text names the agent and the id it was asked for. */
function keeping(id: ProviderId, ids: readonly string[], cwd: () => string): ProviderKit {
  const said = (text: string): TranscriptMessage => ({ uuid: '', role: 'user', timestampMs: 5, isSidechain: false, blocks: [{ type: 'text', text }] })
  const capabilities = { ...echoKit.declares, sessions: { ...echoKit.declares.sessions, import: true } }
  return {
    ...echoKit,
    id,
    declares: capabilities,
    adapter: (context) => ({
      ...must(echoKit.adapter, 'echo has an adapter')(context),
      id,
      capabilities,
      conversations: {
        list: () => Promise.resolve(ids.map((own) => ({ nativeId: own, cwd: cwd(), title: `${id} title`, updatedAtMs: 5 }))),
        load: (own) => (ids.includes(own) ? Promise.resolve([said(`${id} said ${own}`)]) : Promise.reject(new Error('no such conversation'))),
      },
    }),
    settings: (before, binary) => ({ ...before, providers: { ...before.providers, [id]: { enabled: true, binary, defaultModel: null } } }),
  }
}

const sessionsOf = (world: ConformanceWorld) =>
  world.c.service['store'].allSessions().map(({ sessionId, provider }) => ({ sessionId, provider })).sort((a, b) => a.provider.localeCompare(b.provider))

async function textOf(world: ConformanceWorld, id: string): Promise<unknown[]> {
  await world.c.service.conversations.ensureText(asSessionId(id))
  await world.c.service.refresh({ full: true })
  return (await world.c.service.transcript(asSessionId(id))).messages.map((m) => m.blocks)
}

afterEach(() => { vi.restoreAllMocks() })

describe('a conversation with an id of its own', () => {
  it('is a session of its own when another agent has one with the same id, across a restart', async () => {
    let work = ''
    const cwd = (): string => work
    await inWorld([keeping('antigravity', [SHARED], cwd), keeping(ECHO, [SHARED], cwd)], async (world) => {
      work = world.work
      await world.c.service.conversations.discover()
      const both = sessionsOf(world)
      expect(both.map((s) => s.provider)).toEqual(['antigravity', ECHO])
      expect(both[0]?.sessionId).toBe(SHARED)
      expect(both[1]?.sessionId).toMatch(UUID)
      expect(both[1]?.sessionId).not.toBe(SHARED)

      await world.restart()
      expect(await world.c.service.conversations.discover()).toBe(false)
      expect(sessionsOf(world)).toEqual(both)
      for (const { sessionId, provider } of both) {
        expect(await textOf(world, sessionId)).toEqual([[{ type: 'text', text: `${provider} said ${SHARED}` }]])
      }
    })
  })

  it('is listed and read under a UUID when its own id is not one', async () => {
    let work = ''
    const own = 'ses_../..\\é 7'
    await inWorld([keeping(ECHO, [own], () => work)], async (world) => {
      work = world.work
      await world.c.service.conversations.discover()
      const [only, ...others] = sessionsOf(world)
      expect(others).toEqual([])
      expect(only?.sessionId).toMatch(UUID)
      expect(await textOf(world, must(only, 'one session').sessionId)).toEqual([[{ type: 'text', text: `${ECHO} said ${own}` }]])
    })
  })

  it('is logged with its agent and the reason, never the id, when it cannot be one, and stops no other', async () => {
    let work = ''
    const warn = vi.spyOn(log, 'warn')
    await inWorld([keeping(ECHO, ['--dangerous', 'fine'], () => work)], async (world) => {
      work = world.work
      await world.c.service.conversations.discover()
      expect(sessionsOf(world)).toHaveLength(1)
    })
    const said = warn.mock.calls.filter(([, message]) => message === 'could not add a conversation')
    expect(said).toEqual([['auto-import', 'could not add a conversation', { provider: ECHO, error: expect.stringContaining('dash') as string }]])
  })
})
