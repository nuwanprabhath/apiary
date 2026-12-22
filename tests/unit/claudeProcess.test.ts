import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeProcess, type ClaudeExit, type ClaudeRun } from '../../src/main/chat/claudeProcess'
import type { Line } from '../../src/main/chat/protocol'
import type { ReportedLimits } from '../../src/main/chat/rateLimits'
import { unscopedIsolation } from '../../src/main/exec/processIsolation'
import { ScriptedClaude, settled, spawning } from '../fixtures/scriptedClaude'

afterEach(() => { vi.useRealTimers() })

interface Heard { chunks: Line[][]; limits: ReportedLimits[]; exits: ClaudeExit[]; order: string[] }

function run(claude = new ScriptedClaude(), extra: Partial<ClaudeRun> = {}): Heard & { claude: ScriptedClaude; process: ClaudeProcess; started: ReturnType<typeof spawning>['started'] } {
  const { spawn, started } = spawning(claude)
  const heard: Heard = { chunks: [], limits: [], exits: [], order: [] }
  const process = new ClaudeProcess({ command: { bin: 'claude', flags: ['--resume', 'x'] }, cwd: '/work', env: { CLAUDE_CONFIG_DIR: '/acc' }, spawn, ...extra }, {
    scope: 'chat',
    onLines: (lines) => {
      const chunk: Line[] = []
      for (const line of lines) { chunk.push(line); heard.order.push(String(line.type)) }
      heard.chunks.push(chunk)
    },
    onLimits: (l) => { heard.limits.push(l); heard.order.push('limits') },
    onExit: (e) => { heard.exits.push(e); heard.order.push('exit') },
  })
  return { ...heard, claude, process, started }
}

describe('ClaudeProcess', () => {
  it('starts claude in its folder with its flags and the environment given', () => {
    const { started, process } = run()
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ cwd: '/work', env: { CLAUDE_CONFIG_DIR: '/acc' } })
    expect(started[0]?.args.slice(-3)).toEqual(['claude', '--resume', 'x'])
    expect(process.pid).toBe(4242)
  })

  it('hands on whole lines, a chunk at a time, skipping what is not JSON', async () => {
    const { claude, chunks } = run()
    await claude.raw('hello\n{"type":"a"}\n{"type":')
    await claude.raw('"b"}\n{broken\n{"type":"c"}\n')
    expect(chunks).toEqual([[{ type: 'a' }], [{ type: 'b' }, { type: 'c' }]])
  })

  it('hands on limits and answers between the lines they came between', async () => {
    const { claude, process, order, limits, chunks } = run()
    const answer = process.request({ subtype: 'get_settings' }, () => { order.push('answered') })
    await settled()
    const event = { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.5 } } } }
    await claude.says({ type: 'a' }, claude.answerTo('get_settings', { model: 'm' }), { type: 'b' }, event, { type: 'c' })
    expect(order).toEqual(['a', 'answered', 'b', 'limits', 'rate_limit_event', 'c'])
    expect(limits).toEqual([{ sevenDay: { utilization: 50 } }])
    expect(chunks).toHaveLength(1)
    await expect(answer).resolves.toMatchObject({ subtype: 'success', response: { model: 'm' } })
  })

  it('an answer to a request it did not make is dropped', async () => {
    const { claude, chunks } = run()
    await claude.says({ type: 'control_response', response: { request_id: 'nobody' } }, { type: 'control_response' })
    expect(chunks).toEqual([[]])
  })

  it('a request open when claude ends gets an error, after onExit and without being answered', async () => {
    const { claude, process, exits } = run()
    const answered = vi.fn()
    const asked = process.request({ subtype: 'get_settings' }, answered)
    await claude.complains('boom\n')
    claude.exit(3)
    await expect(asked).resolves.toEqual({ subtype: 'error', error: 'claude exited' })
    expect(exits).toEqual([{ code: 3, signal: null, stopped: false, stderr: 'boom\n' }])
    expect(answered).not.toHaveBeenCalled()
  })

  it('once gone it takes nothing: a write is dropped, a request is refused, a stop returns', async () => {
    const { claude, process, exits } = run()
    claude.exit(0)
    await process.exited
    expect(process.writable).toBe(false)
    process.write({ type: 'user' })
    await expect(process.request({ subtype: 'interrupt' })).resolves.toEqual({ subtype: 'error', error: 'This chat has stopped' })
    await process.stop()
    await settled()
    expect(claude.heard).toEqual([])
    expect(claude.signals).toEqual([])
    expect(exits).toHaveLength(1)
  })

  it('a start that fails is an exit with the error, and stop and exited still resolve', async () => {
    const { claude, process, exits } = run()
    const stopped = process.stop()
    claude.child.emit('error', new Error('spawn /nope ENOENT'))
    await stopped
    await process.exited
    expect(exits).toHaveLength(1)
    expect(exits[0]?.stopped).toBe(true)
  })

  it('a start that fails on its own carries the error', async () => {
    const { claude, process, exits } = run()
    claude.child.emit('error', new Error('spawn /nope ENOENT'))
    await process.exited
    expect(exits[0]?.error?.message).toBe('spawn /nope ENOENT')
    expect(exits[0]).toMatchObject({ code: null, signal: null, stopped: false })
  })

  it('says a kill it did not send came from outside, when it runs isolated', async () => {
    const { claude, process, exits } = run(new ScriptedClaude(), { isolate: { isolation: unscopedIsolation(), owner: { kind: 'chat', ref: 'x' } } })
    claude.exit(null, 'SIGKILL')
    await process.exited
    expect(exits).toEqual([{ code: null, signal: 'SIGKILL', cause: 'outside', stopped: false, stderr: '' }])
  })

  it('stop closes stdin and says the exit was asked for, killing a claude that has not gone after 3 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { claude, process, exits } = run(new ScriptedClaude({ ignoresTerm: true }))
    const stopped = process.stop()
    expect([process.stopped, process.writable, claude.child.stdin.writableEnded]).toEqual([true, false, true])
    await vi.advanceTimersByTimeAsync(2999)
    expect(claude.signals).toEqual(['SIGTERM'])
    await vi.advanceTimersByTimeAsync(1)
    await stopped
    expect(claude.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(exits).toEqual([{ code: null, signal: 'SIGKILL', stopped: true, stderr: '' }])
  })

  it('interrupt resolves 2 seconds after the answer, however long that takes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { claude, process } = run()
    const done = vi.fn()
    const answered = vi.fn()
    const asked = process.interrupt(answered).then(done)
    await settled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(answered).not.toHaveBeenCalled()
    await claude.says(claude.answerTo('interrupt'))
    expect(answered).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1999)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await asked
    expect(done).toHaveBeenCalledTimes(1)
  })
})
