import { describe, it, expect, vi } from 'vitest'
import { ActiveTabsService, type ActiveTabsDeps } from '../../src/main/terminals/activeTabsService'
import { log } from '../../src/main/log/logger'
import type { BackgroundTask } from '@shared/backgroundTasks'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asPtyId, asSessionId, type ProviderId } from '@shared/domain/ids'
import type { OpenTab } from '@shared/domain/tabs'

const NOW = 1_000_000
const A = asSessionId('11111111-1111-4111-8111-111111111111')

const SHELL: BackgroundTask = { taskId: 'b1', description: 'Sleep', kind: 'shell', command: null, startedAtMs: null }

const terminalTab = (key: string): OpenTab => ({ windowNumber: 1, key, view: 'terminal', ptyId: asPtyId(key), label: null })
const transcriptTab = (key: string): OpenTab => ({ windowNumber: 1, key, view: 'transcript', ptyId: null, label: null })

interface World {
  tabs?: OpenTab[]
  alive?: boolean
  screen?: string
  lastOutputAt?: number
  startedAt?: number
  chats?: ChatState[]
  tasks?: BackgroundTask[]
  /** What the store has for a session, and what a pty runs. */
  stored?: Record<string, ProviderId>
  running?: Record<string, ProviderId>
}

function activeTabs(world: World) {
  const backgroundTaskList = vi.fn(async () => world.tasks ?? [])
  const turnOver = vi.fn(async () => {})
  const working = vi.fn(async () => {})
  const deps: ActiveTabsDeps = {
    tabs: { list: () => world.tabs ?? [] },
    pty: {
      has: () => world.alive ?? true,
      screen: () => world.screen ?? '',
      lastOutputAt: () => world.lastOutputAt ?? 0,
      startedAt: () => world.startedAt ?? 0,
      providerOf: (id) => world.running?.[id] ?? null,
    },
    chats: { state: (id) => world.chats?.find((c) => c.sessionId === id) ?? null },
    transcripts: { backgroundTaskList },
    providerOfSession: (id) => world.stored?.[id] ?? null,
    conversations: { terminalWorking: working, terminalTurnOver: turnOver, terminalSession: () => null },
    now: () => NOW,
  }
  const service = new ActiveTabsService(deps)
  const list = () => service.list()
  return { list, backgroundTaskList, turnOver, working }
}

describe('ActiveTabsService', () => {
  it('lists each tab with its window, key, view and label, and no pty id', async () => {
    const { list } = activeTabs({
      tabs: [{ windowNumber: 2, key: 'new:pending', view: 'transcript', ptyId: null, label: 'Fork of billing' }],
    })
    expect(await list()).toEqual([
      { windowNumber: 2, key: 'new:pending', view: 'transcript', label: 'Fork of billing', status: 'stopped', provider: 'claude' },
    ])
  })

  it('a terminal takes its status from its pty output', async () => {
    const { list } = activeTabs({ tabs: [terminalTab('s1')], lastOutputAt: NOW - 100 })
    expect((await list()).map((t) => t.status)).toEqual(['running'])
  })

  it('a dead pty is stopped even while a background task is recorded, and its file is not read', async () => {
    const { list, backgroundTaskList } = activeTabs({ tabs: [terminalTab('s1')], alive: false, tasks: [SHELL] })
    expect((await list()).map((t) => t.status)).toEqual(['stopped'])
    expect(backgroundTaskList).not.toHaveBeenCalled()
  })

  it('an idle terminal with only a command left is on a background command; with a subagent it is running', async () => {
    const { list } = activeTabs({ tabs: [terminalTab('s1')], tasks: [SHELL] })
    expect((await list()).map((t) => t.status)).toEqual(['background'])
    const agent = activeTabs({ tabs: [terminalTab('s1')], tasks: [SHELL, { ...SHELL, taskId: 'a1', kind: 'agent' }] })
    expect((await agent.list()).map((t) => t.status)).toEqual(['running'])
  })

  it('a task an earlier claude left unfinished is not running in this terminal', async () => {
    const left: BackgroundTask = { ...SHELL, taskId: 'a1', kind: 'agent', startedAtMs: NOW - 5000 }
    const stale = activeTabs({ tabs: [terminalTab('s1')], startedAt: NOW - 4000, tasks: [left] })
    expect((await stale.list()).map((t) => t.status)).toEqual(['idle'])
    const own = activeTabs({ tabs: [terminalTab('s1')], startedAt: NOW - 4000, tasks: [left, { ...left, taskId: 'a2', startedAtMs: NOW - 3000 }] })
    expect((await own.list()).map((t) => t.status)).toEqual(['running'])
  })

  it('a terminal waiting on a prompt stays waiting with a background task', async () => {
    const { list } = activeTabs({
      tabs: [terminalTab('s1')],
      screen: 'Do you want to proceed?\n❯ 1. Yes\n  2. No',
      tasks: [SHELL],
    })
    expect((await list()).map((t) => t.status)).toEqual(['waiting'])
  })

  it('a chat tab takes its status from its chat', async () => {
    const { list } = activeTabs({ tabs: [transcriptTab(A)], chats: [{ ...emptyChatState(A), status: 'busy' }] })
    expect((await list()).map((t) => t.status)).toEqual(['running'])
  })

  it('an idle chat with a command left is on a background command, from the chat, without reading the file', async () => {
    const chat: ChatState = {
      ...emptyChatState(A), status: 'idle', backgroundTasks: [SHELL],
    }
    const { list, backgroundTaskList } = activeTabs({ tabs: [transcriptTab(A)], chats: [chat] })
    expect((await list()).map((t) => t.status)).toEqual(['background'])
    expect(backgroundTaskList).not.toHaveBeenCalled()
  })

  it('a transcript tab with no chat and no terminal is stopped', async () => {
    const { list } = activeTabs({ tabs: [transcriptTab('s1')] })
    expect((await list()).map((t) => t.status)).toEqual(['stopped'])
  })

  it('logs once why a terminal tab turned running or waiting, by rule and line, with none of the screen', async () => {
    const info = vi.spyOn(log, 'info').mockImplementation(() => {})
    const world: World = { tabs: [terminalTab('s1')], screen: 'a private reply\n· Forging… (2s · thinking)\n❯ ', lastOutputAt: NOW - 9000 }
    const { list } = activeTabs(world)
    await list()
    await list()
    const running = info.mock.calls.filter(([scope]) => scope === 'activity')
    expect(running).toEqual([['activity', 'terminal tab is running', { ptyId: 's1', rule: 'spinner', line: 2, tasks: 0, msSinceOutput: 9000 }]])
    expect(JSON.stringify(running)).not.toContain('private')
    world.screen = '❯ '
    await list()
    world.lastOutputAt = NOW - 100
    await list()
    expect(info.mock.calls.filter(([scope]) => scope === 'activity').at(-1)?.[2]).toMatchObject({ rule: 'output', msSinceOutput: 100 })
    // A question is logged the same way, so a tab showing one that is not there can be traced.
    world.screen = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel'
    await list()
    await list()
    const waiting = info.mock.calls.filter(([scope, msg]) => scope === 'activity' && msg === 'terminal tab is waiting')
    expect(waiting).toEqual([['activity', 'terminal tab is waiting', { ptyId: 's1', rule: 'prompt', line: 4, tasks: 0, msSinceOutput: 100 }]])
    info.mockRestore()
  })
})

describe('the provider of an open tab', () => {
  const PROMPT = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel'

  it('is its session’s, which the store keeps across a restart, or else what its pty runs', async () => {
    const { list } = activeTabs({
      tabs: [transcriptTab(A), terminalTab('s2'), { ...terminalTab('new:1'), ptyId: asPtyId('new:1') }, transcriptTab('s4')],
      stored: { [A]: 'antigravity', s2: 'antigravity' },
      running: { 'new:1': 'antigravity' },
    })
    expect((await list()).map((t) => t.provider)).toEqual(['antigravity', 'antigravity', 'antigravity', 'claude'])
  })

  it('reads its terminal with that provider’s screen profile', async () => {
    const { list } = activeTabs({ tabs: [terminalTab('s1')], screen: PROMPT, running: { s1: 'codex' } })
    const [tab] = await list()
    expect(tab?.status).toBe('idle')
    expect(tab?.question).toBeUndefined()
  })

  it('looks for a new terminal’s conversation after its first turn and when it ends', async () => {
    const world: World = { tabs: [terminalTab('new:1')], lastOutputAt: NOW - 100, running: { 'new:1': 'antigravity' } }
    const { list, turnOver } = activeTabs(world)
    await list()
    expect(turnOver).not.toHaveBeenCalled()
    world.lastOutputAt = 0
    await list()
    expect(turnOver).toHaveBeenCalledTimes(1)
    expect(turnOver).toHaveBeenLastCalledWith('new:1', 'new:1', false)
    await list()
    expect(turnOver).toHaveBeenCalledTimes(1)
    world.alive = false
    await list()
    expect(turnOver).toHaveBeenCalledTimes(2)
  })

  it('says a terminal is working each time it is read, and no more once its turn is over', async () => {
    const world: World = { tabs: [terminalTab('new:1')], lastOutputAt: NOW - 100, running: { 'new:1': 'antigravity' } }
    const { list, working } = activeTabs(world)
    await list()
    await list()
    expect(working.mock.calls).toEqual([['new:1'], ['new:1']])
    world.lastOutputAt = 0
    await list()
    world.alive = false
    await list()
    expect(working).toHaveBeenCalledTimes(2)
  })

  it('says when a turn ends in a terminal whose tab shows the chat', async () => {
    const world: World = { tabs: [{ ...terminalTab(A), view: 'transcript' }], lastOutputAt: NOW - 100, running: { [A]: 'antigravity' } }
    const { list, turnOver } = activeTabs(world)
    await list()
    world.lastOutputAt = 0
    await list()
    expect(turnOver).toHaveBeenLastCalledWith(A, A, true)
  })
})
