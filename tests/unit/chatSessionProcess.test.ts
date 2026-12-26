import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { ChatManager } from '../../src/main/chat/chatManager'
import type { ReportedLimits } from '../../src/main/chat/rateLimits'
import { stubAccounts } from '../fixtures/launchAccounts'
import {
  canUseTool, delta, INTERRUPTED, messageStart, replayOf, NOTICE_RESULT, RESULT, ScriptedClaude, settled, spawning,
} from '../fixtures/scriptedClaude'
import { claudeChatOf } from '../fixtures/claudeChatOf'

const SESSION = asSessionId('11111111-2222-3333-4444-555555555555')

afterEach(() => { vi.useRealTimers() })

function start(claude = new ScriptedClaude(), bin = 'claude'): { claude: ScriptedClaude; manager: ChatManager; states: ChatState[]; now: () => ChatState; limits: ReportedLimits[] } {
  const states: ChatState[] = []
  const limits: ReportedLimits[] = []
  const manager = new ChatManager({
    chatOf: claudeChatOf({ claudeBin: () => bin, accounts: stubAccounts(), spawn: spawning(claude).spawn, onLimits: (_account, l) => { limits.push(l) } }),
    accounts: stubAccounts(), onChange: (s) => { states.push(s) },
  })
  manager.start(SESSION, '/')
  const now = (): ChatState => {
    const state = manager.state(SESSION)
    if (state === null) throw new Error('no chat')
    return state
  }
  return { claude, manager, states, now, limits }
}

const timers = (): void => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }) }

describe('ChatSession: what claude prints', () => {
  it('stays busy with the message sent when claude first clears a command the last run left unfinished', async () => {
    const { claude, manager, states, now } = start()
    manager.send(SESSION, 'carry on')
    states.length = 0
    await claude.says(NOTICE_RESULT)
    expect(states.map((s) => s.status)).not.toContain('idle')
    expect(now()).toMatchObject({ status: 'busy', lastTurn: null })
    await claude.says(messageStart, RESULT)
    expect(states.at(-1)?.status).toBe('idle')
  })

  it('reads a line cut in two, even inside a character, and skips what is not JSON', async () => {
    const { claude, now } = start()
    const line = Buffer.from(`Last login: today\nnot json {\n[1]\n${JSON.stringify(messageStart)}\n${JSON.stringify(delta('café'))}\n`)
    const cut = line.indexOf(Buffer.from('é')) + 1
    await claude.raw(line.subarray(0, cut))
    expect(now().streaming?.text).toBe('')
    await claude.raw(line.subarray(cut))
    expect(now().streaming?.text).toBe('café')
  })

  it('hands on the account limits of a rate_limit_event', async () => {
    const { claude, limits } = start()
    await claude.says({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.14 } } } })
    expect(limits).toEqual([{ fiveHour: { utilization: 14 } }])
  })

  it('a prompt that comes in the same chunk as the end of the turn before it can still be answered', async () => {
    const { claude, manager, now } = start()
    manager.send(SESSION, 'one')
    await claude.says(canUseTool('p1', 'ls'), RESULT, replayOf('two'), canUseTool('p2', 'pwd'))
    expect(now().permissions.map((p) => p.requestId)).toEqual(['p2'])
    manager.respond(SESSION, 'p1', { behavior: 'allow' })
    manager.respond(SESSION, 'p2', { behavior: 'allow' })
    await settled()
    const replies = claude.heard.filter((l) => l.type === 'control_response')
    expect(replies).toEqual([{ type: 'control_response', response: { subtype: 'success', request_id: 'p2', response: { behavior: 'allow', updatedInput: { command: 'pwd' } } } }])
    expect(now().permissions).toEqual([])
  })

  it('a prompt claude cancels goes, and a later answer writes nothing', async () => {
    const { claude, manager, now } = start()
    await claude.says(canUseTool('p1', 'ls'))
    expect(now().permissions).toHaveLength(1)
    await claude.says({ type: 'control_cancel_request', request_id: 'p1' })
    expect(now().permissions).toEqual([])
    manager.respond(SESSION, 'p1', { behavior: 'allow' })
    await settled()
    expect(claude.heard.filter((l) => l.type === 'control_response')).toEqual([])
  })
})

describe('ChatSession: how its claude ends', () => {
  it('an exit mid-turn with a prompt open ends the chat, saying the last three lines of stderr', async () => {
    const { claude, manager, states, now } = start()
    manager.send(SESSION, 'hi')
    await claude.says(messageStart, delta('Part'), canUseTool('p1', 'ls'))
    await claude.complains(`${'x'.repeat(3000)}\none\ntwo\nthr`)
    await claude.complains('ee\n')
    claude.exit(3)
    await settled()
    expect(now()).toMatchObject({ status: 'exited', error: 'one\ntwo\nthree', streaming: null, permissions: [], turnStartedAt: null })
    expect(states.filter((s) => s.status === 'exited')).toHaveLength(1)
    expect(() => { manager.send(SESSION, 'more') }).toThrow('This session is not running as a chat')
    expect(() => { manager.respond(SESSION, 'p1', { behavior: 'allow' }) }).toThrow('This session is not running as a chat')
  })

  it('keeps only the last 2000 characters of stderr', async () => {
    const { claude, now } = start()
    await claude.complains(`dropped${'x'.repeat(2000)}`)
    claude.exit(1)
    await settled()
    expect(now().error).toBe('x'.repeat(2000))
  })

  it.each([
    [127, '/nowhere/claude', 'program-not-found'],
    [126, '/nowhere/claude', 'program-not-found'],
    [127, process.execPath, null],
    [126, process.execPath, null],
    [7, '/nowhere/claude', null],
  ])('an exit with code %s of the program at %s is read as %s', async (code, bin, errorCode) => {
    const { claude, now } = start(new ScriptedClaude(), bin)
    claude.exit(code)
    await settled()
    expect(now()).toMatchObject({ status: 'exited', errorCode })
  })

  it.each([
    [0, null, null],
    [7, null, 'claude exited (7)'],
    [null, 'SIGTERM' as const, 'claude exited (SIGTERM)'],
  ])('an exit with code %s and signal %s and no stderr says %s', async (code, signal, error) => {
    const { claude, now } = start()
    claude.exit(code, signal)
    await settled()
    expect(now()).toMatchObject({ status: 'exited', error })
  })

  it('a request in flight when claude ends is told so', async () => {
    const { claude, manager } = start()
    const asked = manager.mcp(SESSION, { kind: 'status' })
    claude.exit(1)
    await expect(asked).rejects.toThrow('claude exited')
  })

  it('a stdin that breaks is not an error of its own', async () => {
    const { claude, manager, now } = start()
    claude.child.stdin.emit('error', new Error('EPIPE'))
    manager.send(SESSION, 'hi')
    expect(now().status).toBe('busy')
    await settled()
  })
})

describe('ChatSession: stop', () => {
  it('stopped before claude has said anything, it ends with no error, its stdin closed', async () => {
    const { claude, manager, now } = start()
    await manager.stop(SESSION)
    expect(now()).toMatchObject({ status: 'exited', error: null })
    expect(claude.signals).toEqual(['SIGTERM'])
    expect(claude.child.stdin.writableEnded).toBe(true)
  })

  it('a claude that ignores SIGTERM is killed 3 seconds later, and a request made meanwhile is refused', async () => {
    timers()
    const { claude, manager, now } = start(new ScriptedClaude({ ignoresTerm: true }))
    const stopped = manager.stop(SESSION)
    expect(() => { manager.send(SESSION, 'late') }).toThrow('This chat has stopped')
    await expect(manager.mcp(SESSION, { kind: 'status' })).rejects.toThrow('This chat has stopped')
    await vi.advanceTimersByTimeAsync(2999)
    expect(claude.signals).toEqual(['SIGTERM'])
    await vi.advanceTimersByTimeAsync(1)
    await stopped
    expect(claude.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(now()).toMatchObject({ status: 'exited', error: null })
  })
})

describe('ChatSession: interrupt', () => {
  it('ends a turn claude answers for but never ends, 2 seconds after the answer', async () => {
    timers()
    const { claude, manager, now } = start()
    manager.send(SESSION, 'hi')
    manager.interrupt(SESSION)
    await settled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(now().status).toBe('busy')
    await claude.says(claude.answerTo('interrupt'))
    await vi.advanceTimersByTimeAsync(1999)
    expect(now().status).toBe('busy')
    await vi.advanceTimersByTimeAsync(1)
    expect(now()).toMatchObject({ status: 'idle', turnStartedAt: null })
  })

  it('leaves the next turn alone when the stopped one gave its result', async () => {
    timers()
    const { claude, manager, now } = start()
    manager.send(SESSION, 'hi')
    manager.interrupt(SESSION)
    await settled()
    await claude.says(claude.answerTo('interrupt'), INTERRUPTED)
    expect(now().status).toBe('idle')
    await vi.advanceTimersByTimeAsync(100)
    manager.send(SESSION, 'next')
    await vi.advanceTimersByTimeAsync(5000)
    expect(now().status).toBe('busy')
  })
})
