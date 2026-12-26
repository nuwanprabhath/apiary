import { must } from './support/must'
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorktreeResolver } from '../../src/main/git/worktreeResolver'
import { SessionCatalog } from '../../src/main/sessions/sessionCatalog'
import type { SessionStore } from '../../src/main/store/sessionStore'
import type { SessionSource } from '../../src/main/sources/sessionSource'
import { extractMeta } from '../../src/main/scanner/sessionScanner'

/** A store that knows nothing, so a pass resolves no folders and spawns no processes. */
function fakeStore(): SessionStore {
  return {
    fileStamps: () => new Map(),
    distinctCwds: () => [],
    syncAll: () => {},
    allSessions: () => [],
    getSession: () => null,
    removeMissing: () => ({ removed: [], kept: [] }),
  } as unknown as SessionStore
}

interface Harness {
  catalog: SessionCatalog
  scans: Array<() => void>
  passes: () => number
  setDisposed: () => void
  live: Map<string, number>
  detects: () => number
  liveChanged: () => number
}

function harness(opts: { failFirst?: boolean; liveMinIntervalMs?: number } = {}): Harness {
  const scans: Array<() => void> = []
  let passes = 0
  let disposed = false
  let detects = 0
  let liveChanged = 0
  const live = new Map<string, number>()
  const source = {
    id: 'claude',
    owns: () => false,
    scan: () => {
      passes += 1
      const n = passes
      return new Promise((resolve, reject) => {
        scans.push(() => (opts.failFirst && n === 1 ? reject(new Error('boom')) : resolve([])))
      })
    },
  } as unknown as SessionSource
  const catalog = new SessionCatalog({
    store: fakeStore(),
    sources: [source],
    worktrees: new WorktreeResolver({ exec: async () => { throw new Error('no git in this test') } }),
    detectLive: async () => { detects += 1; return new Map(live) },
    liveMinIntervalMs: opts.liveMinIntervalMs,
    onLiveChanged: () => { liveChanged += 1 },
    isDisposed: () => disposed,
    updateSearchIndex: async () => {},
  })
  return {
    catalog, scans, passes: () => passes, setDisposed: () => { disposed = true }, live,
    detects: () => detects, liveChanged: () => liveChanged,
  }
}

/** One turn of the event loop, so queued promise work has run; no clock involved. */
const tick = (): Promise<void> => new Promise((r) => { setImmediate(r) })

describe('SessionCatalog refresh state machine', () => {
  it('joins a refresh requested mid-pass and runs exactly one rerun for all joiners', async () => {
    const h = harness()
    const a = h.catalog.refresh()
    await tick()
    const b = h.catalog.refresh()
    const c = h.catalog.refresh()
    expect(h.passes()).toBe(1) // running: nobody started a second pass
    must(h.scans[0])()
    await tick()
    expect(h.passes()).toBe(2) // rerun-queued -> one chained pass, not two
    must(h.scans[1])()
    await Promise.all([a, b, c])
    expect(h.passes()).toBe(2)
  })

  it('returns to idle: a refresh after completion starts a fresh pass', async () => {
    const h = harness()
    const a = h.catalog.refresh()
    await tick()
    must(h.scans[0])()
    await a
    const b = h.catalog.refresh()
    await tick()
    expect(h.passes()).toBe(2)
    must(h.scans[1])()
    await b
  })

  it('a failed pass rejects its awaiters, drops the queued rerun and does not wedge the next refresh', async () => {
    const h = harness({ failFirst: true })
    const a = h.catalog.refresh()
    await tick()
    const b = h.catalog.refresh() // queues a rerun that must be dropped
    must(h.scans[0])()
    await expect(a).rejects.toThrow('boom')
    await expect(b).rejects.toThrow('boom')
    expect(h.passes()).toBe(1)
    const c = h.catalog.refresh()
    await tick()
    must(h.scans[1])()
    await c
    expect(h.passes()).toBe(2)
  })

  it('schedules no rerun once disposed, and whenIdle resolves after the in-flight pass', async () => {
    const h = harness()
    const a = h.catalog.refresh()
    await tick()
    void h.catalog.refresh()
    h.setDisposed()
    const idle = h.catalog.whenIdle()
    must(h.scans[0])()
    await Promise.all([a, idle])
    expect(h.passes()).toBe(1)
  })

  it('whenIdle never rejects, even when the pass failed', async () => {
    const h = harness({ failFirst: true })
    const a = h.catalog.refresh().catch(() => {})
    await tick()
    const idle = h.catalog.whenIdle()
    must(h.scans[0])()
    await expect(idle).resolves.toBeUndefined()
    await a
  })
})

describe('SessionCatalog live map', () => {
  it('is replaced wholesale at the end of a pass and read through isLive', async () => {
    const h = harness()
    expect(h.catalog.isLive('s1')).toBe(false)
    h.live.set('s1', 4242)
    const p = h.catalog.refresh()
    await tick()
    must(h.scans[0])()
    await p
    expect(h.catalog.isLive('s1')).toBe(true)
    h.live.clear()
    expect(h.catalog.isLive('s1')).toBe(true)
  })
})

describe('SessionCatalog live-session detection is throttled (MAIN-1)', () => {
  // A scoped pass never reads these files (they do not exist); it only reaches the live step.
  const scoped = ['/x/a.jsonl']

  it('runs one process scan for any number of scoped passes inside the window', async () => {
    const h = harness({ liveMinIntervalMs: 60_000 })
    for (let i = 0; i < 6; i += 1) await h.catalog.refresh({ paths: scoped })
    expect(h.detects()).toBe(1)
  })

  it('a full pass always scans, whatever the window says', async () => {
    const h = harness({ liveMinIntervalMs: 60_000 })
    await h.catalog.refresh({ paths: scoped })
    const full = h.catalog.refresh()
    await vi.waitFor(() => { expect(h.scans).toHaveLength(1) })
    must(h.scans[0])()
    await full
    expect(h.detects()).toBe(2)
  })

  it('a session that starts inside the window still turns live when the window ends, and the tree is told', async () => {
    const h = harness({ liveMinIntervalMs: 40 })
    await h.catalog.refresh({ paths: scoped })
    h.live.set('11111111-1111-4111-8111-111111111111', 4242)
    await h.catalog.refresh({ paths: scoped }) // inside the window: no scan yet
    expect(h.detects()).toBe(1)
    expect(h.catalog.isLive('11111111-1111-4111-8111-111111111111')).toBe(false)

    await vi.waitFor(() => { expect(h.catalog.isLive('11111111-1111-4111-8111-111111111111')).toBe(true) })
    expect(h.detects()).toBe(2)
    expect(h.liveChanged()).toBe(1)
  })

  it('the follow-up scan is one per window however many passes asked for it, and says nothing when nothing changed', async () => {
    const h = harness({ liveMinIntervalMs: 40 })
    await h.catalog.refresh({ paths: scoped })
    for (let i = 0; i < 5; i += 1) await h.catalog.refresh({ paths: scoped })
    await vi.waitFor(() => { expect(h.detects()).toBe(2) })
    expect(h.liveChanged()).toBe(0)
  })
})

describe('SessionCatalog scoped and full passes', () => {
  type ScanArg = { isUnchanged?: (p: string, s: number, m: number) => boolean; stats?: { filesSeen: number; filesParsed: number } }
  function pruneHarness(stored: string[], seenByScan: string[], scanSeen = seenByScan.length) {
    const removeMissing = vi.fn((_provider: string, _seen: ReadonlySet<string>) => ({ removed: ['gone'], kept: [] as string[] }))
    const store = {
      fileStamps: () => new Map(stored.map((p) => [p, { size: 1, mtimeMs: 1 }])),
      distinctCwds: () => [], syncAll: () => {}, allSessions: () => [], getSession: () => null,
      removeMissing,
    } as unknown as SessionStore
    const updates: Array<{ sessionIds: string[] | null }> = []
    const source = {
      id: 'claude',
      owns: () => true,
      readMeta: async (path: string) => ({ ...await extractMeta(path), provider: 'claude' }),
      scan: async (o?: ScanArg) => {
        for (const p of seenByScan) o?.isUnchanged?.(p, 1, 1)
        if (o?.stats) o.stats.filesSeen = scanSeen
        return []
      },
    } as unknown as SessionSource
    const catalog = new SessionCatalog({
      store, sources: [source],
      worktrees: new WorktreeResolver({ exec: async () => { throw new Error('no git') } }),
      detectLive: async () => new Map(), isDisposed: () => false,
      updateSearchIndex: async (scope) => { updates.push(scope) },
    })
    return { catalog, removeMissing, updates }
  }

  it('a full pass removes the row of a stored file the walk no longer finds', async () => {
    const h = pruneHarness(['/a.jsonl', '/gone.jsonl'], ['/a.jsonl'])
    await h.catalog.refresh()
    expect(h.removeMissing).toHaveBeenCalledTimes(1)
    const seen = must(h.removeMissing.mock.calls[0])[1]
    expect(seen.has('/a.jsonl')).toBe(true)
    expect(seen.has('/gone.jsonl')).toBe(false)
    expect(h.updates).toEqual([{ sessionIds: null }])
  })

  it('a full pass whose walk saw nothing while rows exist prunes nothing', async () => {
    const h = pruneHarness(['/a.jsonl'], [], 0)
    await h.catalog.refresh()
    expect(h.removeMissing).not.toHaveBeenCalled()
  })

  it('a scoped pass never prunes and hands the index only the ids it re-read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-catalog-'))
    try {
      const file = join(dir, 'abc.jsonl')
      writeFileSync(file, JSON.stringify({ type: 'user', sessionId: 'abc', cwd: dir, message: { role: 'user', content: 'hi' } }) + '\n')
      const h = pruneHarness([file], [])
      await h.catalog.refresh({ paths: [file] })
      expect(h.removeMissing).not.toHaveBeenCalled()
      expect(h.updates).toHaveLength(1)
      expect(must(h.updates[0]).sessionIds).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('SessionCatalog over several sources', () => {
  type ScanArg = { stats?: { filesSeen: number; filesParsed: number } }

  function several(other: { seen: number; fails?: boolean }) {
    const pruned: string[] = []
    const read: string[] = []
    const store = {
      fileStamps: (provider: string) => new Map([[`/${provider}/a.jsonl`, { size: 1, mtimeMs: 1 }]]),
      distinctCwds: () => [], syncAll: () => {}, allSessions: () => [], getSession: () => null,
      removeMissing: (provider: string) => { pruned.push(provider); return { removed: [], kept: [] } },
    } as unknown as SessionStore
    const source = (id: string, seen: number, fails = false) => ({
      id,
      owns: (path: string) => path.startsWith(`/${id}/`),
      readMeta: async (path: string) => { read.push(`${id}:${path}`); return null },
      scan: async (o?: ScanArg) => {
        if (fails) throw new Error('unreadable')
        if (o?.stats) o.stats.filesSeen = seen
        return []
      },
    } as unknown as SessionSource)
    const catalog = new SessionCatalog({
      store, sources: [source('claude', 3), source('antigravity', other.seen, other.fails)],
      worktrees: new WorktreeResolver({ exec: async () => { throw new Error('no git') } }),
      detectLive: async () => new Map(), isDisposed: () => false, updateSearchIndex: async () => {},
    })
    return { catalog, pruned, read }
  }

  it('prunes each source on its own, and one that found nothing prunes nothing', async () => {
    const both = several({ seen: 2 })
    await both.catalog.refresh()
    expect(both.pruned).toEqual(['claude', 'antigravity'])
    const empty = several({ seen: 0 })
    await empty.catalog.refresh()
    expect(empty.pruned).toEqual(['claude'])
  })

  it('a source whose scan fails keeps its rows and does not stop the others', async () => {
    const h = several({ seen: 0, fails: true })
    await h.catalog.refresh()
    expect(h.pruned).toEqual(['claude'])
  })

  it('a scoped pass reads each file through the source that owns it, and skips one nobody owns', async () => {
    const h = several({ seen: 0 })
    await h.catalog.refresh({ paths: ['/antigravity/s.jsonl', '/claude/t.jsonl', '/elsewhere/u.jsonl'] })
    expect(h.read).toEqual(['antigravity:/antigravity/s.jsonl', 'claude:/claude/t.jsonl'])
  })
})
