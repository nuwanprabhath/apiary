import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { asPtyId, asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { capabilitiesOf } from '@shared/providers'
import { realPathOrSelf } from '../../../src/main/git/gitService'
import { log } from '../../../src/main/log/logger'
import { ConversationSync, type SyncRow } from '../../../src/main/providers/conversationSync'
import type { EngineState, JournalHead, SessionJournal } from '../../../src/main/providers/journal/types'
import type { ListedConversation, ProviderAdapter } from '../../../src/main/providers/types'

const A = asSessionId('aaaaaaaa-0000-4000-8000-000000000001')
const B = asSessionId('bbbbbbbb-0000-4000-8000-000000000002')
const PTY = asPtyId('new:11111111-0000-4000-8000-000000000001')

const said: TranscriptMessage = { uuid: 'u', role: 'user', timestampMs: 1, isSidechain: false, blocks: [{ type: 'text', text: 'hello' }] }
const listed = (sessionId: SessionId, updatedAtMs = 2000, cwd = '/work'): ListedConversation => ({ sessionId, cwd, title: 't', updatedAtMs })

function setup() {
  const world = {
    conversations: [] as ListedConversation[],
    rows: new Map<SessionId, SyncRow & { provider: ProviderId }>(),
    engines: new Map<SessionId, EngineState>(),
    heads: [] as JournalHead[],
    chats: new Set<SessionId>(),
    madeByChat: new Set<SessionId>(),
    terminals: new Set<SessionId>(),
    opening: new Set<SessionId>(),
    ptys: new Set<string>([PTY]),
    enabled: true,
    imports: true,
    now: 1000,
  }
  const list = vi.fn(async () => [...world.conversations])
  const load = vi.fn(async (): Promise<TranscriptMessage[]> => [said])
  const reconcile = vi.fn(async () => 'appended' as const)
  const journal: SessionJournal = {
    create: async (head) => { world.heads.push(head) },
    append: async () => {}, setTitle: async () => {}, trim: async () => {}, reconcile,
  }
  const create = vi.spyOn(journal, 'create')
  const adapter = (id: ProviderId): ProviderAdapter => ({ id, conversations: id === 'antigravity' ? { list, load } : null }) as ProviderAdapter
  const added = vi.fn(async () => {
    for (const h of world.heads) world.rows.set(h.sessionId, { cwd: h.cwd, lastActiveAtMs: h.startedAtMs, provider: 'antigravity' })
  })
  const sync = new ConversationSync({
    registry: {
      all: () => [adapter('claude'), adapter('antigravity')],
      isEnabled: (id) => id === 'claude' || world.enabled,
      capabilities: (id) => { const can = capabilitiesOf(id); return { ...can, sessions: { ...can.sessions, import: world.imports } } },
      ofSession: (id) => adapter(world.rows.get(id)?.provider ?? 'claude'),
    },
    journalOf: (id) => (id === 'antigravity' ? journal : null),
    rows: {
      get: (id) => world.rows.get(id) ?? null,
      of: (provider) => [...world.rows].filter(([, r]) => r.provider === provider).map(([sessionId, { cwd }]) => ({ sessionId, cwd })),
    },
    engine: {
      of: (id) => world.engines.get(id) ?? null,
      update: (id, patch) => { world.engines.set(id, { needsLoad: true, model: null, effort: null, permissionMode: null, ...world.engines.get(id), ...patch }) },
    },
    surfaces: {
      chat: (id) => world.chats.has(id),
      madeByChat: (id) => world.madeByChat.has(id),
      terminal: (id) => world.terminals.has(id),
      opening: (id) => world.opening.has(id),
      alive: (ptyId) => world.ptys.has(ptyId),
    },
    added,
    now: () => world.now,
    realFolder: realPathOrSelf,
  })
  const known = (id: SessionId, cwd = '/work'): void => { world.rows.set(id, { cwd, lastActiveAtMs: 500, provider: 'antigravity' }) }
  return { world, sync, list, load, create, reconcile, added, known }
}

describe('ConversationSync', () => {
  it('does nothing and starts nothing for Claude', async () => {
    const { sync, world, list, load } = setup()
    world.enabled = false
    await sync.discover()
    sync.terminalStarting(PTY, '/work', 'claude')
    sync.markUsedInTerminal(A)
    await sync.settle(PTY)
    await sync.requireFree(A)
    await sync.ensureText(A)
    expect(list).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()
    expect(world.engines.size).toBe(0)
  })

  it('asks a program that said it cannot list its conversations for none', async () => {
    const { sync, world, list } = setup()
    world.conversations = [listed(A)]
    world.imports = false
    expect(await sync.discover()).toBe(false)
    expect(list).not.toHaveBeenCalled()
  })

  it('auto-import adds rows and loads no text', async () => {
    const { sync, world, load, added } = setup()
    world.conversations = [listed(A), listed(B)]
    await sync.discover()
    expect([...world.rows.keys()]).toEqual([A, B])
    expect(world.engines.get(A)?.needsLoad).toBe(true)
    expect(load).not.toHaveBeenCalled()
    await sync.discover()
    expect(added).toHaveBeenCalledTimes(1)
  })

  it('an empty list removes nothing', async () => {
    const { sync, world, known, added } = setup()
    known(A)
    await sync.discover()
    expect(world.rows.has(A)).toBe(true)
    expect(added).not.toHaveBeenCalled()
  })

  it('one conversation that cannot be written does not stop the others', async () => {
    const { sync, world, create, added } = setup()
    world.conversations = [listed(A), listed(B)]
    create.mockRejectedValueOnce(new Error('disk full'))
    await expect(sync.discover()).resolves.toBe(true)
    expect([...world.rows.keys()]).toEqual([B])
    await expect(sync.discover()).resolves.toBe(true)
    expect([...world.rows.keys()]).toEqual([B, A])
    expect(added).toHaveBeenCalledTimes(2)
    await expect(sync.discover()).resolves.toBe(false)
  })

  it('says which conversation a scan left out, and of which agent', async () => {
    const { sync, world, added } = setup()
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    onTestFinished(() => { warn.mockRestore() })
    world.conversations = [listed(A), listed(B)]
    added.mockImplementation(async () => { world.rows.set(B, { cwd: '/work', lastActiveAtMs: 1, provider: 'antigravity' }) })
    await sync.discover()
    expect(warn.mock.calls).toEqual([
      ['auto-import', 'could not add a conversation', { provider: 'antigravity', sessionId: A, error: 'a scan did not list it' }],
    ])
  })

  it('an import dialog opens even when what was found cannot be scanned', async () => {
    const { sync, world, added } = setup()
    world.conversations = [listed(A)]
    added.mockRejectedValue(new Error('disk full'))
    await expect(sync.discoverWithin(1000)).resolves.toBeUndefined()
  })

  it('a list that does not answer is waited for no longer than asked', async () => {
    const { sync, list } = setup()
    list.mockImplementation(() => new Promise(() => {}))
    await expect(sync.discoverWithin(1)).resolves.toBeUndefined()
  })

  it('opening loads text once', async () => {
    const { sync, world, known, load, reconcile } = setup()
    known(A)
    await Promise.all([sync.ensureText(A), sync.ensureText(A)])
    await sync.ensureText(A)
    expect(load).toHaveBeenCalledTimes(1)
    expect(reconcile).toHaveBeenCalledWith(A, [said], 500)
    expect(world.engines.get(A)?.needsLoad).toBe(false)
  })

  it('a read of the transcript survives a failed load, and an import loads each session', async () => {
    const { sync, known, load } = setup()
    known(A)
    known(B)
    load.mockRejectedValueOnce(new Error('agy is gone'))
    await expect(sync.loadIfPossible(A)).resolves.toBeUndefined()
    load.mockClear()
    await sync.importText([A, B])
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('a load for a note is waited for no longer than asked, and says when a terminal’s text could not be read', async () => {
    const { sync, world, known, load } = setup()
    known(A)
    load.mockImplementationOnce(() => new Promise(() => {}))
    await expect(sync.loadWithin(A, 1)).resolves.toEqual({ terminalMissing: false })

    known(B)
    load.mockRejectedValueOnce(new Error('agy is gone'))
    await expect(sync.loadWithin(B, 1000)).resolves.toEqual({ terminalMissing: false })
    world.terminals.add(B)
    load.mockRejectedValueOnce(new Error('agy is gone'))
    await expect(sync.loadWithin(B, 1000)).resolves.toEqual({ terminalMissing: true })
    world.engines.set(B, { needsLoad: false, model: null, effort: null, permissionMode: null })
    await expect(sync.loadWithin(B, 1000)).resolves.toEqual({ terminalMissing: false })
  })

  it('a transcript read while a chat has the conversation starts nothing', async () => {
    const { sync, world, known, load } = setup()
    known(A)
    world.chats.add(A)
    await sync.ensureText(A)
    expect(load).not.toHaveBeenCalled()
  })

  it('reads what is said in a terminal each time it is asked, for more may have been said', async () => {
    const { sync, world, known, load, reconcile } = setup()
    known(A)
    world.terminals.add(A)
    await sync.loadForView(A)
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(world.engines.get(A)?.needsLoad).toBe(true)
    await expect(sync.loadWithin(A, 1000)).resolves.toEqual({ terminalMissing: false })
    expect(load).toHaveBeenCalledTimes(2)
    world.terminals.clear()
    await sync.loadForView(A)
    await sync.loadForView(A)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('a second look at a session in its terminal does not wait for the text that is new', async () => {
    const { sync, world, known, load } = setup()
    known(A)
    world.terminals.add(A)
    await sync.loadForView(A)
    load.mockImplementation(() => new Promise(() => {}))
    await expect(sync.loadForView(A)).resolves.toBeUndefined()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('a turn over in a terminal is read when its chat view is on screen, for a new terminal too', async () => {
    const { sync, world, known, load, reconcile } = setup()
    known(A)
    world.terminals.add(A)
    await sync.terminalTurnOver(asPtyId(A), A, false)
    expect(load).not.toHaveBeenCalled()
    await sync.terminalTurnOver(asPtyId(A), A, true)
    expect(reconcile).toHaveBeenLastCalledWith(A, [said], 500)
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(B)]
    await sync.terminalTurnOver(PTY, asSessionId(PTY), true)
    expect(reconcile).toHaveBeenLastCalledWith(B, [said], 2000)
  })

  it('writes nothing when a surface opened during the load', async () => {
    const { sync, world, known, load, reconcile } = setup()
    known(A)
    load.mockImplementation(async () => { world.chats.add(A); return [said] })
    await sync.ensureText(A)
    expect(reconcile).not.toHaveBeenCalled()
  })

  it('opening stops a running load first', async () => {
    const { sync, known, load, reconcile } = setup()
    known(A)
    let release = (): void => {}
    load.mockImplementation(() => new Promise((resolve) => { release = () => { resolve([said]) } }))
    const loading = sync.ensureText(A)
    let free = false
    const opening = sync.requireFree(A).then(() => { free = true })
    await Promise.resolve()
    expect(free).toBe(false)
    release()
    await Promise.all([loading, opening])
    expect(reconcile).not.toHaveBeenCalled()
  })

  it('an import before the first turn still matches the terminal', async () => {
    const { sync, world } = setup()
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(A)]
    await sync.discover()
    await sync.settle(PTY)
    expect(sync.terminalSession(PTY)).toBe(A)
  })

  describe('a new terminal in a long first turn', () => {
    /** Reads the terminal as working at each of these times. */
    const workingAt = async ({ world, sync }: ReturnType<typeof setup>, ...times: number[]): Promise<void> => {
      for (const at of times) {
        world.now = 1000 + at
        await sync.terminalWorking(PTY)
      }
    }

    it('is matched before the turn is over', async () => {
      const s = setup()
      s.sync.terminalStarting(PTY, '/work', 'antigravity')
      s.world.conversations = [listed(A)]
      await workingAt(s, 0, 4999)
      expect(s.list).not.toHaveBeenCalled()
      await workingAt(s, 5000)
      expect(s.sync.terminalSession(PTY)).toBe(A)
      await workingAt(s, 15_000, 45_000)
      expect(s.list).toHaveBeenCalledTimes(1)
    })

    it('is looked for three times in a turn, and again in the next', async () => {
      const s = setup()
      s.sync.terminalStarting(PTY, '/work', 'antigravity')
      await workingAt(s, 0, 5000, 5500, 15_000, 45_000, 90_000, 600_000)
      expect(s.list).toHaveBeenCalledTimes(3)
      await s.sync.terminalTurnOver(PTY, asSessionId(PTY), false)
      await workingAt(s, 700_000, 704_000)
      expect(s.list).toHaveBeenCalledTimes(4)
      await workingAt(s, 705_000)
      expect(s.list).toHaveBeenCalledTimes(5)
    })

    it('waits for the end of the turn when the conversation has no title yet', async () => {
      const s = setup()
      s.sync.terminalStarting(PTY, '/work', 'antigravity')
      s.world.conversations = [{ ...listed(A), title: null }]
      await workingAt(s, 0, 5000)
      expect(s.sync.terminalSession(PTY)).toBeNull()
      await s.sync.terminalTurnOver(PTY, asSessionId(PTY), false)
      expect(s.sync.terminalSession(PTY)).toBe(A)
    })

    it('is not given what another new terminal of the folder may have begun', async () => {
      const s = setup()
      const other = asPtyId('new:22222222-0000-4000-8000-000000000002')
      s.world.ptys.add(other)
      s.sync.terminalStarting(PTY, '/work', 'antigravity')
      s.sync.terminalStarting(other, '/work', 'antigravity')
      s.world.conversations = [listed(A)]
      await workingAt(s, 0, 5000)
      expect(s.sync.terminalSession(PTY)).toBeNull()
      s.world.ptys.delete(other)
      await workingAt(s, 15_000)
      expect(s.sync.terminalSession(PTY)).toBe(A)
    })
  })

  it('names the terminal its conversation only once Apiary has the session', async () => {
    const { sync, world, added } = setup()
    let finishScan = (): void => undefined
    const scanned = new Promise<void>((resolve) => { finishScan = resolve })
    const add = added.getMockImplementation()
    added.mockImplementation(async () => { await scanned; await add?.() })
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(A)]
    const settling = sync.settle(PTY)
    await vi.waitFor(() => { expect(added).toHaveBeenCalled() })
    expect(sync.terminalSession(PTY)).toBeNull()
    finishScan()
    await settling
    expect(sync.terminalSession(PTY)).toBe(A)
  })

  it('knows which conversations a terminal of its own has run', async () => {
    const { sync, world, known } = setup()
    const elsewhere = asSessionId('c')
    known(elsewhere)
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(A)]
    await sync.settle(PTY)
    world.ptys.delete(PTY)
    expect([sync.ranInTerminal(A), sync.ranInTerminal(B), sync.ranInTerminal(elsewhere)]).toEqual([true, false, false])
    await sync.terminalNamed(B, '/work', 'antigravity')
    sync.markUsedInTerminal(elsewhere)
    expect([sync.ranInTerminal(B), sync.ranInTerminal(elsewhere)]).toEqual([true, true])
  })

  it('matches only what was unknown when the terminal started, of its folder, updated since, not a chat', async () => {
    const { sync, world, known } = setup()
    known(A)
    const [old, elsewhere, chatted] = [asSessionId('c'), asSessionId('d'), asSessionId('e')]
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.madeByChat.add(chatted)
    world.conversations = [listed(A), listed(old, 10), listed(elsewhere, 2000, '/other'), listed(chatted), listed(B)]
    await sync.settle(PTY)
    expect(sync.terminalSession(PTY)).toBe(B)
    expect(world.heads.map((h) => h.sessionId)).toEqual([B])
  })

  it('a session Apiary named for a terminal is listed at once, with its text still to be read, and is never another terminal\'s', async () => {
    const { sync, world, added } = setup()
    sync.terminalStarting(PTY, '/work', 'antigravity')
    await sync.terminalNamed(A, '/work', 'antigravity')
    expect(added).toHaveBeenCalledTimes(1)
    expect(world.heads).toEqual([{ sessionId: A, cwd: '/work', title: null, startedAtMs: world.now }])
    expect(world.engines.get(A)?.needsLoad).toBe(true)
    // Its own terminal has ended, and it is all there is.
    world.conversations = [listed(A)]
    await sync.settle(PTY)
    expect(sync.terminalSession(PTY)).toBeNull()
    await expect(sync.requireFree(A)).resolves.toBeUndefined()
    world.conversations = [listed(A), listed(B)]
    await sync.settle(PTY)
    expect(sync.terminalSession(PTY)).toBe(B)
  })

  it('a candidate of an unmatched terminal is refused until it ends', async () => {
    const { sync, world, load } = setup()
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(A), listed(B)]
    await sync.discover()
    await expect(sync.requireFree(A)).rejects.toThrow('may be open in the Antigravity terminal')
    await sync.ensureText(A)
    expect(world.engines.get(A)?.needsLoad).toBe(true)
    world.ptys.delete(PTY)
    await expect(sync.requireFree(A)).resolves.toBeUndefined()
    await sync.ensureText(A)
    expect(load).toHaveBeenCalledTimes(2)
    expect(world.engines.get(A)?.needsLoad).toBe(false)
  })

  it.each(['chats', 'terminals'] as const)('a candidate is refused while the surface asking for it (%s) is already marked as opening', async (asking) => {
    const { sync, world } = setup()
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(A), listed(B)]
    await sync.discover()
    world[asking].add(A)
    world.opening.add(A)
    await expect(sync.requireFree(A)).rejects.toThrow('may be open in the Antigravity terminal')
    expect(sync.terminalSession(PTY)).toBeNull()
  })

  it('refuses what may be the terminal’s when the list cannot be read', async () => {
    const { sync, list, known } = setup()
    sync.terminalStarting(PTY, '/work', 'antigravity')
    known(A)
    list.mockRejectedValue(new Error('agy is gone'))
    await expect(sync.requireFree(A)).rejects.toThrow('may be open')
  })

  describe('a folder reached through a link', () => {
    const dir = mkdtempSync(join(tmpdir(), 'linked-'))
    const [real, link] = [join(dir, 'real'), join(dir, 'link')]
    mkdirSync(real)
    symlinkSync(real, link)
    afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

    it('is the folder agy names by its real path', async () => {
      const { sync, world, known } = setup()
      known(A, real)
      sync.terminalStarting(PTY, link, 'antigravity')
      world.conversations = [listed(A, 2000, real), listed(B, 2000, real)]
      await sync.settle(PTY)
      expect(sync.terminalSession(PTY)).toBe(B)
    })

    it('has its conversations refused, and read again later, while a terminal may be on them', async () => {
      const { sync, world } = setup()
      sync.terminalStarting(PTY, link, 'antigravity')
      world.conversations = [listed(A, 2000, real), listed(B, 2000, real)]
      await sync.discover()
      await sync.ensureText(A)
      expect(world.engines.get(A)?.needsLoad).toBe(true)
      await expect(sync.requireFree(A)).rejects.toThrow('may be open')
    })

    it('that is gone still matches as it is written', async () => {
      const { sync, world } = setup()
      const gone = join(dir, 'gone')
      mkdirSync(gone)
      sync.terminalStarting(PTY, gone, 'antigravity')
      rmSync(gone, { recursive: true })
      world.conversations = [listed(A, 2000, gone)]
      await sync.settle(PTY)
      expect(sync.terminalSession(PTY)).toBe(A)
    })
  })

  it('two candidates are not guessed', async () => {
    const { sync, world } = setup()
    sync.terminalStarting(PTY, '/work', 'antigravity')
    world.conversations = [listed(A), listed(B)]
    await sync.settle(PTY)
    expect(sync.terminalSession(PTY)).toBeNull()
    expect(world.heads).toEqual([])
  })

  it('a terminal started on a known session marks its journal as behind', async () => {
    const { sync, world, known } = setup()
    known(A)
    world.engines.set(A, { needsLoad: false, model: null, effort: null, permissionMode: null })
    sync.markUsedInTerminal(A)
    expect(world.engines.get(A)?.needsLoad).toBe(true)
  })
})
