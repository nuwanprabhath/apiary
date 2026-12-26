import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { emptyChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { renderScreen } from '../../../src/main/pty/screen'
import { SessionDriver, type SessionEvent } from '../../../src/main/driving/sessionDriver'

const S = asSessionId('11111111-1111-4111-8111-111111111111')
const fixture = (name: string): Promise<string> => renderScreen(readFileSync(join(__dirname, '..', '..', 'fixtures', 'activity', `${name}.txt`), 'utf8'))

let prompt = ''
let idle = ''
beforeAll(async () => { prompt = await fixture('permission-prompt'); idle = await fixture('startup-idle') })

function setup(o: { chat?: boolean } = {}) {
  let screen: string | null = null
  let tick: (() => void) | null = null
  const stopTimer = vi.fn()
  const deps = {
    chat: {
      state: vi.fn((id: typeof S) => (o.chat === true ? { ...emptyChatState(id), status: 'idle' as const } : null)),
      start: vi.fn(), startNew: vi.fn(), startIn: vi.fn(), startFork: vi.fn(), send: vi.fn(), interrupt: vi.fn(), respond: vi.fn(),
      terminalBusy: vi.fn(async () => ({ busy: false, backgroundTasks: 0 })), onState: vi.fn(() => () => {}),
    },
    typeIntoTerminal: vi.fn(async () => {}), typeKey: vi.fn((_id: string, _keys: string) => {}),
    session: () => ({ title: 'Ticket work' }), folders: () => [], createWorktree: vi.fn(), describeFolder: vi.fn(),
    openSession: vi.fn(), refresh: vi.fn(async () => {}), now: () => 1_000_000, sleep: async () => {},
    terminalScreen: () => screen,
    every: (fn: () => void) => { tick = fn; return stopTimer },
  }
  const driver = new SessionDriver(deps)
  const events: SessionEvent[] = []
  driver.onEvent((e) => events.push(e))
  return { driver, events, stopTimer, typeKey: deps.typeKey, typeText: deps.typeIntoTerminal, show: (s: string | null) => { screen = s }, tick: () => tick?.(), hasTimer: () => tick !== null }
}

describe('prompt events for a driven terminal', () => {
  it('a screen that turns to a prompt emits one event with its lines; the same screen again emits nothing', () => {
    const w = setup()
    w.driver.watch(S)
    w.show(prompt)
    w.tick()
    w.tick()
    expect(w.events).toHaveLength(1)
    const e = w.events[0]
    expect(e).toMatchObject({ kind: 'prompt', sessionId: S, title: 'Ticket work' })
    const screen = e?.kind === 'prompt' ? e.screen : ''
    expect(screen).toContain('Do you want to proceed?')
    expect(screen.length).toBeLessThanOrEqual(3000)
    expect(screen.split('\n').length).toBeLessThanOrEqual(40)
  })

  it('speaks again after the prompt cleared and came back', () => {
    const w = setup()
    w.driver.watch(S)
    w.show(prompt); w.tick()
    w.show(idle); w.tick()
    w.show(prompt); w.tick()
    expect(w.events).toHaveLength(2)
  })

  it('send to a terminal showing a prompt types nothing and says what it waits on', async () => {
    const w = setup()
    w.show(prompt)
    const r = await w.driver.send(S, 'hello')
    expect(r).toMatchObject({ blocked: expect.stringContaining('Do you want to proceed?') as unknown })
    expect(w.typeText).not.toHaveBeenCalled()
  })

  it('an idle input box emits nothing', () => {
    const w = setup()
    w.driver.watch(S)
    w.show(idle)
    w.tick()
    expect(w.events).toEqual([])
  })

  it('an unwatched session emits nothing, and there is no timer while nothing is watched', () => {
    const w = setup()
    w.show(prompt)
    w.tick()
    expect(w.events).toEqual([])
    expect(w.hasTimer()).toBe(false)
  })

  it('a session with a live chat is not read from a screen, and the timer stops with the last watch', () => {
    const w = setup({ chat: true })
    w.driver.watch(S)
    w.show(prompt)
    w.tick()
    expect(w.events).toEqual([])
    w.driver.unwatch(S)
    expect(w.stopTimer).toHaveBeenCalled()
  })

  it('answerPrompt refuses without a prompt on screen and types the digit with one', async () => {
    const w = setup()
    w.driver.watch(S)
    w.show(idle)
    await expect(w.driver.answerPrompt(S, { choice: 2 })).rejects.toThrow(/no prompt/i)
    w.show(prompt)
    await w.driver.answerPrompt(S, { choice: 2 })
    expect(w.typeKey.mock.calls).toEqual([[S, '2']])
  })

  it('answerPrompt types no text over a terminal\'s prompt, whose highlighted option Enter would take, and points to choice', async () => {
    const w = setup()
    w.show(prompt)
    await expect(w.driver.answerPrompt(S, { text: 'no, use the other branch' })).rejects.toThrow(/choice/)
    expect(w.typeText).not.toHaveBeenCalled()
    expect(w.typeKey).not.toHaveBeenCalled()
  })
})
