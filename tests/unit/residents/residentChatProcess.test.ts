import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ResidentMessage } from '@shared/domain/residents'
import type { ReportedLimits } from '../../../src/main/chat/rateLimits'
import { ResidentChat, type ResidentChatDeps } from '../../../src/main/residents/residentChat'
import type { ResidentLaunch } from '../../../src/main/residents/residentFlags'
import { ResidentSpace, TOOL_WAIT_MS } from '../../../src/main/residents/residentSpace'
import {
  canUseTool, delta, INTERRUPTED, messageStart, replayOf, NOTICE_RESULT, RESULT, ScriptedClaude, settled, spawning,
} from '../../fixtures/scriptedClaude'

const dirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

interface Bed { chat: ResidentChat; pushed: ResidentMessage[]; ended: string[]; limits: ReportedLimits[]; started: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[]; space: ResidentSpace }

function bed(claudes: ScriptedClaude[], extra: Partial<ResidentChatDeps> = {}): Bed {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-resident-process-'))
  dirs.push(dir)
  const space = new ResidentSpace(dir, 'regent')
  const pushed: ResidentMessage[] = []
  const ended: string[] = []
  const limits: ReportedLimits[] = []
  const { spawn, started } = spawning(...claudes)
  const chat = new ResidentChat({
    space, spawn, name: () => 'Regent', claudeBin: () => 'claude', env: () => ({ APIARY_TEST_ENV: 'yes' }),
    launch: async () => launchOf(space), titleOf: () => null,
    onMessage: (m) => { pushed.push(m) }, onActivity: () => {},
    onTurnEnded: (_origin, text) => { ended.push(text) }, onLimits: (l) => { limits.push(l) },
    ...extra,
  })
  return { chat, pushed, ended, limits, started, space }
}

const launchOf = (space: ResidentSpace): ResidentLaunch =>
  ({ mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'You are Regent.', permissionMode: 'manual' })

const timers = (): void => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }) }

describe('ResidentChat: what claude prints', () => {
  it('keeps the turn of the message sent when claude first clears a command the last run left unfinished', async () => {
    const claude = new ScriptedClaude()
    const { chat, ended } = bed([claude])
    await chat.send('hello')
    await claude.says(NOTICE_RESULT)
    expect(ended).toEqual([])
    await claude.says(messageStart, delta('here'), RESULT)
    expect(ended).toHaveLength(1)
  })

  it('starts it in the resident\'s folder with its environment, and writes the message', async () => {
    const claude = new ScriptedClaude()
    const { chat, started, space } = bed([claude])
    await chat.send('hello')
    await settled()
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ cwd: space.dir, env: { APIARY_TEST_ENV: 'yes', MCP_TOOL_TIMEOUT: String(TOOL_WAIT_MS) } })
    expect(claude.prompts()).toEqual(['hello'])
  })

  it('reads a line cut in two, even inside a character, and skips what is not JSON', async () => {
    const claude = new ScriptedClaude()
    const { chat, ended } = bed([claude])
    await chat.send('hello')
    const bytes = Buffer.from(`Last login: today\nnot json {\n[1]\n${JSON.stringify(messageStart)}\n${JSON.stringify(delta('café'))}\n${JSON.stringify(RESULT)}\n`)
    const cut = bytes.indexOf(Buffer.from('é')) + 1
    await claude.raw(bytes.subarray(0, cut))
    expect(ended).toEqual([])
    await claude.raw(bytes.subarray(cut))
    expect(ended).toEqual(['café'])
  })

  it('hands on the account limits of a rate_limit_event, which opens no turn', async () => {
    const claude = new ScriptedClaude()
    const { chat, limits } = bed([claude])
    await chat.start()
    await claude.says({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.14 } } } })
    expect(limits).toEqual([{ fiveHour: { utilization: 14 } }])
    expect(chat.busy).toBe(false)
  })

  it('a prompt claude cancels goes, and a later answer writes nothing', async () => {
    const claude = new ScriptedClaude()
    const { chat } = bed([claude])
    await chat.send('hello')
    await claude.says(canUseTool('p1', 'ls'))
    expect(chat.permissions().map((p) => p.requestId)).toEqual(['p1'])
    await claude.says({ type: 'control_cancel_request', request_id: 'p1' })
    expect(chat.permissions()).toEqual([])
    chat.answerPermission('p1', true)
    await settled()
    expect(claude.heard.filter((l) => l.type === 'control_response')).toEqual([])
  })

  it('a prompt still open at the end of its turn can be answered', async () => {
    const claude = new ScriptedClaude()
    const { chat } = bed([claude])
    await chat.send('hello')
    await claude.says(canUseTool('p1', 'ls'), RESULT)
    chat.answerPermission('p1', true)
    await settled()
    expect(claude.heard.at(-1)).toEqual({ type: 'control_response', response: { subtype: 'success', request_id: 'p1', response: { behavior: 'allow', updatedInput: { command: 'ls' } } } })
  })
})

describe('ResidentChat: how its claude ends', () => {
  it('an exit mid-turn with a prompt open keeps what it said, adds the last line of stderr, and drops the prompt', async () => {
    const claude = new ScriptedClaude()
    const { chat, ended } = bed([claude])
    await chat.send('hello')
    await claude.says(messageStart, delta('Part'), canUseTool('p1', 'ls'), { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't', task_type: 'local_bash', description: 'Sleep' }] })
    await claude.complains(`first\n${'y'.repeat(150)}`)
    await claude.complains(`${'y'.repeat(150)}\n`)
    claude.exit(3)
    await settled()
    expect(ended).toEqual([`Part\n\nRegent stopped unexpectedly: ${'y'.repeat(200)}`])
    expect(chat.permissions()).toEqual([])
    expect(chat.backgroundTasks()).toEqual([])
    expect(chat.running).toBe(false)
    chat.answerPermission('p1', true)
    await settled()
    expect(claude.heard.filter((l) => l.type === 'control_response')).toEqual([])
  })

  it.each([
    [7, null, 'exit 7'],
    [null, 'SIGTERM' as const, 'exit SIGTERM'],
  ])('an exit with code %s and signal %s and no stderr says "%s"', async (code, signal, reason) => {
    const claude = new ScriptedClaude()
    const { chat, ended } = bed([claude])
    await chat.send('hello')
    claude.exit(code, signal)
    await settled()
    expect(ended).toEqual([`Regent stopped unexpectedly: ${reason}`])
  })

  it('a claude that cannot be started ends the turn with the reason, and the next message starts another', async () => {
    const broken = new ScriptedClaude()
    const next = new ScriptedClaude()
    const { chat, ended } = bed([broken, next])
    await chat.send('hello')
    broken.child.emit('error', new Error('spawn /nope ENOENT'))
    await settled()
    expect(ended).toEqual(['Regent stopped unexpectedly: spawn /nope ENOENT'])
    await chat.send('again')
    await settled()
    expect(next.prompts()).toEqual(['again'])
  })

  it('a launch that fails says it could not be started', async () => {
    const { chat, ended } = bed([], { launch: async () => { throw new Error('no space') } })
    await chat.send('hello')
    expect(ended).toEqual(['Regent could not be started: no space'])
    expect(chat.running).toBe(false)
  })

  it('stderr of the claude before is not the reason the next one ends', async () => {
    const first = new ScriptedClaude()
    const second = new ScriptedClaude()
    const { chat, ended } = bed([first, second])
    await chat.send('one')
    await first.complains('old trouble\n')
    first.exit(1)
    await settled()
    await chat.send('two')
    second.exit(2)
    await settled()
    expect(ended).toEqual(['Regent stopped unexpectedly: old trouble', 'Regent stopped unexpectedly: exit 2'])
  })
})

describe('ResidentChat: stop', () => {
  it('stopped while it is still starting, the claude that comes up is ended and the turn with it', async () => {
    const claude = new ScriptedClaude()
    let go: () => void = () => {}
    const ready = new Promise<void>((r) => { go = r })
    const made: { space?: ResidentSpace } = {}
    const { chat, ended, space } = bed([claude], { launch: async () => { await ready; if (made.space === undefined) throw new Error('no space'); return launchOf(made.space) } })
    made.space = space
    const sent = chat.send('hello')
    expect(chat.launching).toBe(true)
    const stopped = chat.stop()
    go()
    await stopped
    await sent
    await settled()
    expect(claude.signals).toEqual(['SIGTERM'])
    expect(chat.running).toBe(false)
    expect(chat.busy).toBe(false)
    expect(ended).toEqual([''])
  })

  it('a message sent as it is stopped never says it could not be started', async () => {
    const claude = new ScriptedClaude()
    const { chat, ended, pushed } = bed([claude])
    await chat.start()
    const sent = chat.send('late')
    const stopped = chat.stop()
    await Promise.all([sent, stopped])
    await settled()
    expect(chat.busy).toBe(false)
    expect(ended).toEqual([''])
    expect(pushed.map((m) => m.text)).toEqual(['late'])
  })

  it('a claude that ignores SIGTERM is killed 3 seconds later', async () => {
    timers()
    const claude = new ScriptedClaude({ ignoresTerm: true })
    const { chat } = bed([claude])
    await chat.start()
    const stopped = chat.stop()
    expect(claude.child.stdin.writableEnded).toBe(true)
    await vi.advanceTimersByTimeAsync(2999)
    expect(claude.signals).toEqual(['SIGTERM'])
    await vi.advanceTimersByTimeAsync(1)
    await stopped
    expect(claude.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(chat.running).toBe(false)
  })
})

describe('ResidentChat: interrupt', () => {
  it('ends a turn claude answers for but never ends, 2 seconds after the answer', async () => {
    timers()
    const claude = new ScriptedClaude()
    const { chat, ended } = bed([claude])
    await chat.send('hello')
    await claude.says(messageStart, delta('Part'))
    chat.interrupt()
    await settled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(chat.busy).toBe(true)
    await claude.says(claude.answerTo('interrupt'))
    await vi.advanceTimersByTimeAsync(1999)
    expect(chat.busy).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(chat.busy).toBe(false)
    expect(ended).toEqual(['Part'])
  })

  it('leaves the next turn alone when the answer, the result and that turn come in one chunk', async () => {
    timers()
    const claude = new ScriptedClaude()
    const { chat, ended } = bed([claude])
    await chat.send('hello')
    chat.interrupt()
    await settled()
    await claude.says(claude.answerTo('interrupt'), INTERRUPTED, messageStart, delta('On my own'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(chat.busy).toBe(true)
    expect(ended).toEqual([''])
  })

  it('an answer to some other request ends nothing', async () => {
    timers()
    const claude = new ScriptedClaude()
    const { chat } = bed([claude])
    await chat.send('hello')
    chat.interrupt()
    await claude.says({ type: 'control_response', response: { subtype: 'success', request_id: 'another' } })
    await vi.advanceTimersByTimeAsync(5000)
    expect(chat.busy).toBe(true)
  })

  it('an interrupt the old claude never answered does not end the turn the next claude carries on', async () => {
    timers()
    const first = new ScriptedClaude()
    const second = new ScriptedClaude()
    const { chat, ended } = bed([first, second])
    await chat.send('one')
    chat.interrupt()
    await settled()
    const stopped = chat.stop()
    const sent = chat.send('two')
    await stopped
    await sent
    await settled()
    expect(second.prompts()).toEqual(['two'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(chat.busy).toBe(true)
    await second.says(replayOf('two'), messageStart, delta('Done.'), RESULT)
    expect(ended).toEqual(['Done.'])
  })
})
