import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import type { Signal } from '@shared/domain/proactive'
import type { SessionHit } from '@shared/domain/residents'
import { readableOnly } from '../../../src/main/app/proactiveContainer'
import { sessionSignals } from '../../../src/main/app/proactiveSessions'
import { recordWorld } from '../../fixtures/regentRecord'
import { scopeToAccount } from '../../../src/main/app/residentsContainer'
import type { DeskParts } from '../../../src/main/desk/deskPiece'
import { slackDesk } from '../../../src/main/desk/slackDesk'
import type { SessionKnowledge } from '../../../src/main/knowledge/types'
import { scanHistory } from '../../../src/main/proactive/historyScan'
import { createReadAccess } from '../../../src/main/providers/helperAccess'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps, ToolResult } from '../../../src/main/residents/mcp/toolKit'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, webContents: { fromId: () => undefined } }))

describe('proactive mode and a session the helpers may not read', () => {
  it("a withheld chat's question makes no signal", () => {
    const sink = vi.fn()
    const feed = sessionSignals({ sink, now: () => 1, watch: () => {}, timers: { setTimer: () => 1, clearTimer: () => {} } })
    const heard = readableOnly(feed, (id) => id !== AGY)
    const asking = { uuid: 'a1', role: 'assistant', timestampMs: 1, isSidechain: false, blocks: [{ type: 'text', text: 'The job failed on a flaky test. Shall I retry it?' }] }
    const chat = (sessionId: string, o: Partial<ChatState>): ChatState => ({ sessionId, seq: 1, status: 'busy', live: [], turnStartedAt: null, ...o }) as ChatState
    for (const id of [AGY, CLAUDE]) {
      heard.hear(chat(id, { turnStartedAt: 1 }))
      heard.hear(chat(id, { status: 'idle', live: [asking as ChatState['live'][number]] }))
    }
    expect(sink.mock.calls.map(([s]) => (s as Signal).subject)).toEqual([{ type: 'session', id: CLAUDE }])
  })
})

describe('the history scan', () => {
  it('reads no summary of a withheld session', async () => {
    const topics = vi.fn(async (id: string) => [{ title: id, summary: 'did a thing' }])
    const prompts: string[] = []
    await scanHistory({
      allows: () => true, mayRead: (id) => id !== AGY, now: () => 2, model: 'haiku',
      sessions: () => [{ sessionId: AGY, lastActive: 1 }, { sessionId: CLAUDE, lastActive: 1 }],
      knowledge: { topics }, runner: { run: async (req) => { prompts.push(req.prompt); return JSON.stringify({ structured_output: { suggestions: [] } }) } },
    })
    expect(topics.mock.calls).toEqual([[CLAUDE]])
    expect([prompts[0]?.includes(CLAUDE), prompts[0]?.includes(AGY)]).toEqual([true, false])
  })
})

describe('reading stops being allowed while Regent watches', () => {
  it('withdrawing stops a watch already running', () => {
    let consented = true
    const changed = new Set<() => void>()
    const reading = {
      may: (id: string) => id !== AGY || consented,
      onChange: (fn: () => void) => { changed.add(fn); return () => { changed.delete(fn) } },
    }
    const watched = new Set<string>()
    const driver = {
      watch: (id: string) => { watched.add(id) },
      unwatch: vi.fn((id: string) => { watched.delete(id) }),
      watched: () => [...watched],
      onEvent: () => () => {},
    }
    const taskSessions: string[] = [AGY, CLAUDE]
    const tasks = {
      list: () => [{ thread: 't1', state: 'open', sessions: [...taskSessions] }],
      removeSession: (_thread: string, id: string) => { taskSessions.splice(taskSessions.indexOf(id), 1) },
      taskOfSession: (id: string) => (taskSessions.includes(id) ? { thread: 't1' } : null),
      onChanged: () => () => {},
      setQuiet: () => {},
    }
    const record = recordWorld({ file: join(mkdtempSync(join(tmpdir(), 'apiary-watch-')), 'r.json'), now: Date.now }).record
    record.watches.add(AGY)
    const stop = slackDesk({
      bridge: { tasks, handle: () => () => {} }, driver, record, reading, escalated: () => false,
      residents: { names: () => [], onTurnEnded: () => () => {}, setDesk: () => {} },
    } as unknown as DeskParts)
    expect([...watched].sort()).toEqual([CLAUDE, AGY].sort())

    consented = false
    for (const fn of changed) fn()
    expect([[...watched], taskSessions, record.watches.has(AGY)]).toEqual([[CLAUDE], [CLAUDE], false])

    consented = true
    for (const fn of changed) fn()
    expect([...watched]).toEqual([CLAUDE])
    stop()
    expect(changed.size).toBe(0)
  })
})

const CLAUDE = asSessionId('11111111-1111-4111-8111-111111111111')
const AGY = asSessionId('22222222-2222-4222-8222-222222222222')
const PROVIDERS: Record<string, ProviderId> = { [CLAUDE]: 'claude', [AGY]: 'antigravity' }

const hit = (sessionId: typeof CLAUDE, title: string): SessionHit => ({
  sessionId, title, folder: '/work/app', branch: null, lastActive: 1, reason: 'title', topic: null, snippet: null,
})

function world(o: { consented?: boolean; defaultProvider?: ProviderId; origin?: 'user' | 'own' } = {}) {
  const consented = o.consented === true
  const access = createReadAccess({
    helpersMayRead: (p) => p === 'claude' || (p === 'antigravity' && consented),
    live: () => null,
    stored: { providerOf: (id) => PROVIDERS[id] ?? null, isUnknownProvider: () => false },
  })
  const knowledge: SessionKnowledge = {
    find: async () => [hit(AGY, 'Secret plan'), hit(CLAUDE, 'Login fix')],
    topics: async () => [],
    read: async () => 'words',
  }
  const titles: Record<string, string> = { [CLAUDE]: 'Login fix', [AGY]: 'Secret plan' }
  const scoped = scopeToAccount({
    session: (id) => {
      const title = titles[id]
      return title === undefined ? null : { title, provider: PROVIDERS[id] }
    },
    sessionsStarting: () => [CLAUDE, AGY],
    knowledge,
  }, access.may)
  const drive = {
    start: vi.fn(async () => ({ sessionId: AGY, folderName: 'app' })),
    send: vi.fn(async () => 'sent' as const), watch: vi.fn(), interrupt: vi.fn(), answerPrompt: vi.fn(async () => 'Done.'),
    isWatched: () => false, waitingOn: () => null,
  }
  const desk = { drive, slack: { servesSession: () => false } } as unknown as DeskControls
  const deps: ToolDeps = {
    ...scoped,
    openSession: () => {},
    openTabs: () => [
      { windowNumber: 1, key: CLAUDE, view: 'chat', label: null },
      { windowNumber: 1, key: 'pending-1', view: 'terminal', label: 'Secret label', provider: 'antigravity' },
    ],
    focusedWindow: () => 1,
    residents: {
      statusText: () => '', setAttention: () => {}, setActivity: () => {}, names: () => [], ask: () => ({ id: '', name: '' }),
      check: () => ({ id: '', name: '' }), kindOf: () => 'regent', currentOrigin: () => o.origin ?? 'user',
    },
    desk: () => desk,
    providers: {
      several: () => true,
      defaultProvider: () => o.defaultProvider ?? 'claude',
      mayRead: access.mayReadProvider,
      withheld: () => (consented ? [] : [{ provider: 'antigravity', count: 3 }]),
    },
  }
  return { deps, drive }
}

async function call(name: string, args: unknown, deps: ToolDeps): Promise<ToolResult> {
  const tool = toolsFor(['sessions.read', 'workspace.read', 'sessions.drive']).find((t) => t.name === name)
  if (tool === undefined) throw new Error(`no tool ${name}`)
  return tool.call(args, { residentId: 'regent', space: {} as ResidentSpace }, deps)
}

const NOT_SHOWN = '3 Antigravity sessions are not shown'

describe('resident tools and providers', () => {
  it('without consent the session does not exist for a tool', async () => {
    const { deps, drive } = world()
    const calls: [string, Record<string, unknown>][] = [
      ['read_session', { sessionId: AGY }], ['session_topics', { sessionId: AGY }], ['session_jobs', { sessionId: AGY }],
      ['send_to_session', { sessionId: AGY, text: 'x' }], ['watch_session', { sessionId: AGY }], ['interrupt_session', { sessionId: AGY }],
      ['answer_prompt', { sessionId: AGY, choice: 1 }],
    ]
    for (const [name, args] of calls) {
      const r = await call(name, args, deps)
      expect([name, r.isError, r.text.includes('Secret')]).toEqual([name, true, false])
    }
    expect([drive.send, drive.watch, drive.interrupt, drive.answerPrompt].map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 0])
    const found = await call('find_sessions', { query: 'x' }, deps)
    expect(found.text).not.toContain('Secret plan')
    expect(found.text).toContain(NOT_SHOWN)
    expect(found.text).toContain('Settings → Privacy')
    expect(deps.sessionsStarting?.('2')).toEqual([CLAUDE])
  })

  it('with consent names each session\'s provider and filters by it', async () => {
    const { deps } = world({ consented: true })
    const all = await call('find_sessions', { query: 'x' }, deps)
    expect(all.text).toMatch(/Secret plan \(id: [\w-]+\) · Antigravity/)
    expect(all.text).toMatch(/Login fix \(id: [\w-]+\) · Claude/)
    expect(all.text).not.toContain('not shown')
    const only = await call('find_sessions', { query: 'x', provider: 'antigravity' }, deps)
    expect(only.text).toContain('Secret plan')
    expect(only.text).not.toContain('Login fix')
    expect((await call('find_sessions', { query: 'x', provider: 'nobody' }, deps)).isError).toBe(true)
    expect((await call('read_session', { sessionId: AGY }, deps)).text).toContain('Secret plan (Antigravity)')
  })

  it("a withheld tab's label is not listed", async () => {
    const withheld = await call('list_open_tabs', {}, world().deps)
    expect(withheld.text).not.toContain('Secret label')
    expect(withheld.text).toContain('Login fix')
    expect(withheld.text).toContain(NOT_SHOWN)
    const open = await call('list_open_tabs', {}, world({ consented: true }).deps)
    expect(open.text).toContain('Secret label (Antigravity, terminal)')
  })

  it('starts an Antigravity session when asked, or when it is the default', async () => {
    const asked = world({ consented: true })
    await call('start_session', { folderId: 'f', text: 'go', provider: 'antigravity' }, asked.deps)
    expect(asked.drive.start).toHaveBeenLastCalledWith('f', 'go', null, null, null, 'antigravity')
    const byDefault = world({ consented: true, defaultProvider: 'antigravity' })
    await call('start_session', { folderId: 'f', text: 'go' }, byDefault.deps)
    expect(byDefault.drive.start).toHaveBeenLastCalledWith('f', 'go', null, null, null, 'antigravity')
    expect((await call('start_session', { folderId: 'f', text: 'go', provider: 'nobody' }, asked.deps)).isError).toBe(true)
  })

  it('refuses to start one without consent', async () => {
    const { deps, drive } = world({ defaultProvider: 'antigravity' })
    const r = await call('start_session', { folderId: 'f', text: 'go', provider: 'antigravity' }, deps)
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Settings → Privacy')
    expect(drive.start).not.toHaveBeenCalled()
    await call('start_session', { folderId: 'f', text: 'go' }, deps)
    expect(drive.start).toHaveBeenLastCalledWith('f', 'go', null, null, null)
  })

  it('a turn Apiary started itself starts Claude only', async () => {
    const { deps, drive } = world({ consented: true, defaultProvider: 'antigravity', origin: 'own' })
    const gated: ToolDeps = { ...deps, proactive: () => ({ gate: () => ({ ok: true, offerId: null }), guard: async () => ({ ok: true, release: () => {}, slotId: 's' }) }) as never }
    const r = await call('start_session', { folderId: 'f', text: 'go', provider: 'antigravity' }, gated)
    expect(r.isError).toBe(true)
    expect(drive.start).not.toHaveBeenCalled()
  })
})
