/** Conversations agy already has, imported through the handlers the import dialog calls. */
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { createWorld, ipc, journalText, keeps, RECORDED_ID, rowOf, sid, textOf, waitStatus, type Entry, type World } from './world'

const SESSION = sid(RECORDED_ID)

const JOURNALS_ONLY = {
  searchIndex: false, digests: false, logs: false, residentHistory: false, slackMessages: false, pastedImages: false,
  scheduledLogs: false, sessionMetadata: false, proactiveData: false, providerJournals: true,
}

let world: World

beforeEach(() => { world = createWorld() })
afterEach(async () => { await world.dispose() })

/** What agy says it keeps: one conversation of the test's folder, with these words and its own title. */
function agyKeeps(name: string, answer: string): void {
  const listed = [{ sessionId: RECORDED_ID, cwd: world.work, title: 'Named by agy', updatedAt: '2026-12-01T00:00:00Z' }]
  const entries = keeps([{ you: 'Why does the kingfisher test fail?', agy: answer }], listed)
  const titled: Entry = { dir: '<', t: 0, msg: { jsonrpc: '2.0', method: 'session/update', params: { sessionId: RECORDED_ID, update: { sessionUpdate: 'session_info_update', title: 'Named by agy' } } } }
  const end = entries.findIndex((e) => e.msg.id === 2 && e.dir === '<')
  world.record(name, [...entries.slice(0, end), titled, ...entries.slice(end)])
  vi.stubEnv('FAKE_AGY_SAMPLE', name)
}

/** The import dialog: lists what can be imported, then imports the one conversation. */
async function importIt(): Promise<void> {
  const handlers = ipc(world)
  expect((await handlers.discovered()).map((s) => [s.sessionId, s.provider])).toContainEqual([SESSION, 'antigravity'])
  await handlers.importSessions([SESSION])
  await expect.poll(() => journalText(world, SESSION), { timeout: 15_000 }).toContain('kingfisher')
}

/** Regent's `find_sessions`, with the tool dependencies the container gave the residents. */
async function regentFinds(query: string): Promise<string> {
  const { tools, knowledge } = world.c.residents['deps']
  const tool = toolsFor(['sessions.read']).find((t) => t.name === 'find_sessions')
  if (tool === undefined) throw new Error('no find_sessions')
  const space = new ResidentSpace(join(world.work, 'residents'), 'regent')
  const result = await tool.call({ query }, { residentId: 'regent', space }, { ...tools, knowledge } as ToolDeps)
  return JSON.stringify(result)
}

const title = (): string | null | undefined => rowOf(world, SESSION)?.title

describe('importing Antigravity conversations', () => {
  it('finds an imported conversation by search, and by Regent once its owner consented', async () => {
    agyKeeps('kept', 'The heron mock is stale.')
    await importIt()

    await expect.poll(() => world.c.service.searchSessions('heron'), { timeout: 15_000 }).toEqual([SESSION])
    const page = await ipc(world).transcript(SESSION)
    expect(textOf(page.messages)).toContain('The heron mock is stale.')

    expect(await regentFinds('heron')).not.toContain(RECORDED_ID.slice(0, 8))
    expect(await regentFinds('heron')).not.toContain('Named by agy')

    await world.c.privacy.gate.grant('helpersReadAntigravity')
    await expect.poll(() => regentFinds('heron'), { timeout: 15_000 }).toContain('Named by agy')

    await world.c.privacy.gate.revoke('helpersReadAntigravity')
    expect(await regentFinds('heron')).not.toContain('Named by agy')
  })

  it('keeps the name a person gave, and the text agy lost, through a second load and a second import', async () => {
    agyKeeps('kept', 'The heron mock is stale.')
    await importIt()
    await world.c.service.renameSession(SESSION, 'Flaky kingfisher')

    // The chat loads what agy now holds, which lacks what the journal holds.
    agyKeeps('changed', 'The egret fixture is stale.')
    await world.c.chat.start(SESSION, { takeOver: false })
    await waitStatus(world, SESSION, 'idle')
    await expect.poll(() => journalText(world, SESSION)).toContain('egret')
    expect(journalText(world, SESSION)).toContain('heron')
    await world.c.chat.stop(SESSION)
    await world.c.service.refresh()
    expect(title()).toBe('Flaky kingfisher')

    await importIt()
    await world.c.service.refresh({ full: true })
    expect(title()).toBe('Flaky kingfisher')
    await expect.poll(() => world.c.service.searchSessions('egret'), { timeout: 15_000 }).toEqual([SESSION])
  })

  it('erased text stays away from the tab that shows it, until a person opens the session again', async () => {
    agyKeeps('kept', 'The heron mock is stale.')
    await importIt()
    expect(textOf((await ipc(world).transcript(SESSION)).messages)).toContain('heron')

    await world.c.privacy.service.purge(JOURNALS_ONLY)
    const started = world.runs().length
    expect((await ipc(world).readAgain(SESSION)).messages).toEqual([])
    expect(world.runs()).toHaveLength(started)
    expect(journalText(world, SESSION)).not.toContain('heron')

    expect(textOf((await ipc(world).transcript(SESSION)).messages)).toContain('heron')
  })

  it('an erase while a conversation is being loaded leaves none of its text behind', async () => {
    agyKeeps('kept', 'The heron mock is stale.')
    await ipc(world).discovered()
    const loading = world.c.service.conversations.loadIfPossible(SESSION)
    const erased = await world.c.privacy.service.purge(JOURNALS_ONLY)
    await loading

    expect(erased.failed).toEqual([])
    expect(journalText(world, SESSION)).toContain('Named by agy')
    expect(journalText(world, SESSION)).not.toContain('kingfisher')
    // Opening it brings the text back from agy.
    await importIt()
  })
})
