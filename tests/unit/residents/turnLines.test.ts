import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ResidentMessage, ResidentTurnOrigin } from '@shared/domain/residents'
import { agentTime } from '@shared/time'
import { unscopedIsolation } from '../../../src/main/exec/processIsolation'
import { ResidentChat, type ResidentChatDeps } from '../../../src/main/residents/residentChat'
import type { SendShape } from '../../../src/main/residents/residentMessages'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { TAKE_IN_MS } from '../../../src/main/residents/turnLines'
import { delta, INTERRUPTED, messageStart, replayOf, RESULT, ScriptedClaude, settled, spawning } from '../../fixtures/scriptedClaude'

/**
 * Which lines share a turn, and what becomes of the held ones however the turn or the claude ends. The
 * claude here says only what the test writes, so every ordering below is exact.
 */
const dirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const newRoot = (): string => { const d = mkdtempSync(join(tmpdir(), 'apiary-turn-lines-')); dirs.push(d); return d }

interface Bed {
  chat: ResidentChat
  /** Each turn announced to the guard, and each message claude was written, in order. */
  log: string[]
  ended: { origin: ResidentTurnOrigin; text: string }[]
  pushed: ResidentMessage[]
  space: ResidentSpace
  started: { args: string[] }[]
}

function bed(claudes: ScriptedClaude[], extra: Partial<ResidentChatDeps> = {}, root = newRoot()): Bed {
  const space = new ResidentSpace(root, 'regent')
  const log: string[] = []
  const ended: Bed['ended'] = []
  const pushed: ResidentMessage[] = []
  for (const c of claudes) {
    const push = c.heard.push.bind(c.heard)
    c.heard.push = (...lines) => {
      for (const l of lines) if (l.type === 'user') log.push(`write ${(l.message as { content: { text: string }[] }).content.map((b) => b.text).join('')}`)
      return push(...lines)
    }
  }
  const { spawn, started } = spawning(...claudes)
  const chat = new ResidentChat({
    space, spawn, guarded: true, name: () => 'Regent', claudeBin: () => 'claude', env: () => ({}), titleOf: () => null,
    launch: async () => ({ mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'x', permissionMode: 'manual' }),
    onMessage: (m) => { pushed.push(m) }, onActivity: () => {},
    onTurnStarting: (o) => { log.push(`turn ${o}`) }, onTurnEnded: (origin, text) => { ended.push({ origin, text }) },
    ...extra,
  })
  return { chat, log, ended, pushed, space, started }
}

const say = (origin: ResidentTurnOrigin): SendShape => (origin === 'user' ? { origin } : { origin, note: true, shown: 'chip' })
const send = (b: Bed, origin: ResidentTurnOrigin, text: string, shape: SendShape = {}): Promise<boolean> => b.chat.send(text, null, { ...say(origin), ...shape })
/** claude takes `text` in and answers it. */
const answers = (c: ScriptedClaude, text: string, answer = 'ok'): Promise<void> => c.says(replayOf(text), messageStart, delta(answer), RESULT)
const timers = (): void => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) }

describe('one kind of turn at a time', () => {
  it.each(['note', 'cycle', 'proactive'] as const)('the owner\'s message during a %s turn gets a turn of its own right after, with origin user', async (origin) => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, origin, 'theirs')
    await c.says(replayOf('theirs'), messageStart, delta('Busy'))
    void send(b, 'user', 'mine')
    await settled()
    expect(c.prompts()).toEqual(['theirs'])
    // The owner sees it at once, and the resident is not idle.
    expect(b.chat.history().at(-1)?.text).toBe('mine')
    await c.says(RESULT)
    expect(b.log.slice(1)).toEqual([`turn ${origin}`, 'write theirs', 'turn user', 'write mine'])
    await answers(c, 'mine')
    expect(b.ended.map((e) => e.origin)).toEqual([origin, 'user'])
    expect(b.chat.busy).toBe(false)
  })

  it('a note arriving during the owner\'s turn does not join it, and leaves that turn its origin', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'user', 'mine')
    await c.says(replayOf('mine'), messageStart)
    void send(b, 'note', 'news')
    await settled()
    expect(b.chat.lastOrigin).toBe('user')
    expect(c.prompts()).toEqual(['mine'])
    await c.says(delta('done'), RESULT)
    expect(b.log.slice(1)).toEqual(['turn user', 'write mine', 'turn note', 'write news'])
  })

  it('a line of the running turn\'s own class joins it at once, when nothing waits', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'user', 'one')
    await c.says(replayOf('one'), messageStart)
    await send(b, 'slack', 'two')
    expect(c.prompts()).toEqual(['one', 'two'])
    void send(b, 'note', 'news')
    void send(b, 'user', 'three')
    await settled()
    // Another class waits now, so the owner's next line is held too, and goes before it.
    expect(c.prompts()).toEqual(['one', 'two'])
    await c.says(replayOf('two'), RESULT)
    expect(c.prompts()).toEqual(['one', 'two', 'three'])
    await answers(c, 'three')
    expect(c.prompts().at(-1)).toBe('news')
  })

  it('five notes held together make one turn, and a wake among them gets its own', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'user', 'mine')
    await c.says(replayOf('mine'))
    for (const n of ['n1', 'n2']) void send(b, 'note', n)
    void send(b, 'proactive', 'wake')
    for (const n of ['n3', 'n4', 'n5']) void send(b, 'note', n)
    await c.says(RESULT)
    const five = 'n1\n\nn2\n\nn3\n\nn4\n\nn5'
    expect(c.prompts()).toEqual(['mine', five])
    await answers(c, five)
    await answers(c, 'wake')
    expect(b.ended.map((e) => e.origin)).toEqual(['user', 'note', 'proactive'])
    expect(b.space.waitingNotes.list()).toEqual([])
  })

  it('a queued line of the ended turn\'s class still holds the others until claude has answered it', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'n1')
    await c.says(replayOf('n1'), messageStart)
    await send(b, 'note', 'n2')
    void send(b, 'user', 'mine')
    await c.says(RESULT)
    // claude is about to start on n2: written now, the owner's line would share its turn.
    expect(c.prompts()).toEqual(['n1', 'n2'])
    await c.says(replayOf('n2'))
    expect(b.chat.busy).toBe(true)
    await c.says(messageStart, RESULT)
    expect(b.log.slice(-2)).toEqual(['turn user', 'write mine'])
  })

  it('a queued line claude never takes in holds the others no longer than TAKE_IN_MS', async () => {
    timers()
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'n1')
    await c.says(replayOf('n1'))
    await send(b, 'note', 'lost')
    void send(b, 'user', 'mine')
    await c.says(RESULT)
    await vi.advanceTimersByTimeAsync(TAKE_IN_MS - 1)
    expect(c.prompts()).not.toContain('mine')
    await vi.advanceTimersByTimeAsync(1)
    await settled()
    // The guard still holds that turn at the line claude may yet answer.
    expect(b.log.slice(-2)).toEqual(['turn note', 'write mine'])
  })

  it('a local command goes alone, and its result, which has no replay, frees what waits', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'news')
    for (const t of ['first', '/context', 'last']) void send(b, 'user', t)
    await answers(c, 'news')
    expect(c.prompts().at(-1)).toBe('first')
    await answers(c, 'first')
    expect(c.prompts().at(-1)).toBe('/context')
    await c.says(RESULT)
    expect(b.log.slice(-2)).toEqual(['turn user', 'write last'])
  })

  it('a turn claude opens itself keeps the origin of the last one, and holds a line of another class', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'news')
    await answers(c, 'news')
    await c.says(messageStart, delta('My task ended'))
    void send(b, 'user', 'mine')
    await settled()
    expect(c.prompts()).toEqual(['news'])
    await c.says(RESULT)
    expect(b.ended.at(-1)?.origin).toBe('note')
    expect(b.log.slice(-2)).toEqual(['turn user', 'write mine'])
  })

  it('a held wake whose consent has gone is dropped, and its sender told', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    let allowed = true
    await send(b, 'user', 'mine')
    const wake = send(b, 'proactive', 'wake', { still: () => allowed })
    allowed = false
    await answers(c, 'mine')
    await expect(wake).resolves.toBe(false)
    expect(c.prompts()).toEqual(['mine'])
    expect(b.chat.busy).toBe(false)
  })

  it('a resident without a guard writes every line at once, as strict as its strictest', async () => {
    const c = new ScriptedClaude()
    const b = bed([c], { guarded: false })
    await send(b, 'user', 'mine')
    await send(b, 'note', 'news')
    expect(b.log.slice(1)).toEqual(['turn user', 'write mine', 'turn note', 'write news'])
    expect(existsSync(join(b.space.dir, 'waiting-notes.json'))).toBe(false)
  })
})

describe('Stop with lines held', () => {
  it('ends the running turn, then the held lines go, each once', async () => {
    timers()
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'n1')
    await c.says(replayOf('n1'), messageStart, delta('Part'))
    void send(b, 'user', 'mine')
    b.chat.interrupt()
    await settled()
    await c.says(c.answerTo('interrupt'), INTERRUPTED)
    expect(c.prompts()).toEqual(['n1', 'mine'])
    await answers(c, 'mine')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(c.prompts()).toEqual(['n1', 'mine'])
    expect(b.ended.map((e) => e.origin)).toEqual(['note', 'user'])
  })

  it('a note claude had queued and dropped goes again, after the owner\'s message, whose turn stays theirs', async () => {
    timers()
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'n1')
    await c.says(replayOf('n1'), messageStart)
    await send(b, 'note', 'n2')
    b.chat.interrupt()
    await settled()
    void send(b, 'user', 'mine')
    await c.says(c.answerTo('interrupt'), INTERRUPTED)
    expect(c.prompts()).toEqual(['n1', 'n2'])
    await vi.advanceTimersByTimeAsync(2000)
    await settled()
    expect(b.log.slice(-2)).toEqual(['turn user', 'write mine'])
    await answers(c, 'mine')
    expect(b.log.slice(-2)).toEqual(['turn note', 'write n2'])
    await answers(c, 'n2')
    expect(b.space.waitingNotes.list()).toEqual([])
  })

  it('a message stopped before claude took it in is not sent again', async () => {
    timers()
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'note', 'n1')
    b.chat.interrupt()
    await settled()
    await c.says(c.answerTo('interrupt'))
    await vi.advanceTimersByTimeAsync(30_000)
    await settled()
    expect(c.prompts()).toEqual(['n1'])
    expect(b.chat.busy).toBe(false)
    expect(b.space.waitingNotes.list()).toEqual([])
  })
})

describe('a claude that goes with lines held', () => {
  it('a restart hands them, and what the old one had not taken in, to the next claude', async () => {
    const [first, second] = [new ScriptedClaude(), new ScriptedClaude()]
    const b = bed([first, second])
    await send(b, 'note', 'n1')
    await first.says(replayOf('n1'))
    await send(b, 'note', 'n2')
    void send(b, 'user', 'mine')
    await b.chat.stop()
    await settled()
    expect(second.prompts()).toEqual(['mine'])
    await answers(second, 'mine')
    expect(second.prompts()).toHaveLength(2)
    expect(second.prompts()[1]).toMatch(/^\[Raised .*, delivered late\]\nn2$/)
  })

  it('turned off: they are not sent, the chat says so once, and nothing starts', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'proactive', 'wake')
    await c.says(replayOf('wake'))
    const mine = send(b, 'user', 'mine')
    const news = send(b, 'note', 'news')
    await b.chat.stop({ final: true })
    await expect(Promise.all([mine, news])).resolves.toEqual([false, false])
    expect(b.started).toHaveLength(1)
    expect(b.pushed.filter((m) => m.text === 'Regent was stopped before it could answer.' && !m.streaming)).toHaveLength(1)
    expect(b.space.waitingNotes.list()).toEqual([])
    expect(b.chat.busy).toBe(false)
  })

  it('cleared: they go with the conversation', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'user', 'mine')
    await c.says(replayOf('mine'))
    void send(b, 'note', 'news')
    await b.chat.clear()
    await settled()
    expect(b.started).toHaveLength(1)
    expect(b.chat.history()).toEqual([])
    expect(b.space.waitingNotes.list()).toEqual([])
    expect(b.chat.busy).toBe(false)
  })

  it('killed: they start nothing, and go with the note that starts it again, the owner\'s first', async () => {
    const [first, second] = [new ScriptedClaude(), new ScriptedClaude()]
    const killed: string[] = []
    const b = bed([first, second], { onKilled: (cause) => { killed.push(cause) }, isolation: { isolation: unscopedIsolation(), residentId: 'regent' } })
    await send(b, 'note', 'n1')
    await first.says(replayOf('n1'))
    void send(b, 'user', 'mine')
    void send(b, 'proactive', 'wake')
    first.exit(null, 'SIGKILL')
    await settled()
    expect(killed).toHaveLength(1)
    expect(b.started).toHaveLength(1)
    void send(b, 'note', 'you were killed')
    await vi.waitFor(() => { expect(second.prompts()).toEqual(['mine']) })
    await answers(second, 'mine')
    await answers(second, 'wake')
    await answers(second, 'you were killed')
    expect(second.prompts()).toEqual(['mine', 'wake', 'you were killed'])
  })

  it('crashed: a held message starts the next claude; a note the dead one had not taken in waits for it and says when it was raised', async () => {
    const [first, second] = [new ScriptedClaude(), new ScriptedClaude()]
    const b = bed([first, second])
    const before = Date.now()
    await send(b, 'note', 'n1')
    first.exit(1)
    await settled()
    // The note itself starts nothing: a claude that dies on it would be started for ever.
    expect(b.started).toHaveLength(1)
    await send(b, 'user', 'mine')
    expect(second.prompts()).toEqual(['mine'])
    await answers(second, 'mine')
    expect([agentTime(before), agentTime(Date.now())].map((t) => `[Raised ${t}, delivered late]\nn1`)).toContain(second.prompts()[1])
  })
})

describe('a note nobody took in before Apiary went', () => {
  const kept = (b: Bed): string[] => b.space.waitingNotes.list().map((n) => n.text)

  it('arrives once at the next start, held or written, saying when it was raised, with no second chip', async () => {
    const root = newRoot()
    const c = new ScriptedClaude()
    const b = bed([c], {}, root)
    await send(b, 'user', 'mine')
    await c.says(replayOf('mine'))
    void send(b, 'note', 'held')
    expect(kept(b)).toEqual(['held'])
    expect(statSync(join(b.space.dir, 'waiting-notes.json')).mode & 0o777).toBe(0o600)
    await b.chat.close()
    expect(b.started).toHaveLength(1)
    expect(b.pushed.map((m) => m.text)).not.toContain('Regent was stopped before it could answer.')

    const next = new ScriptedClaude()
    const again = bed([next], {}, root)
    expect(again.chat.busy).toBe(false)
    await again.chat.start()
    await vi.waitFor(() => { expect(next.prompts()).toHaveLength(1) })
    const [prompt] = next.prompts()
    expect(prompt).toMatch(/^\[Raised \d{4}-\d\d-\d\d .*, delivered late\]\nheld$/)
    expect(again.log.at(-2)).toBe('turn note')
    expect(kept(again)).toEqual(['held'])
    await answers(next, prompt ?? '')
    expect(kept(again)).toEqual([])
    expect(again.chat.history().filter((m) => m.text === 'chip')).toHaveLength(1)
    await again.chat.close()

    const last = new ScriptedClaude()
    const third = bed([last], {}, root)
    await third.chat.start()
    await settled()
    expect(last.prompts()).toEqual([])
  })

  it('keeps no wake, no cycle, nothing Apiary raises again itself and nothing with a task\'s rights', async () => {
    const c = new ScriptedClaude()
    const b = bed([c])
    await send(b, 'user', 'mine')
    void send(b, 'proactive', 'wake')
    void send(b, 'cycle', 'cycle')
    void send(b, 'note', 'relisted', { relisted: true })
    void send(b, 'slack', 'task')
    expect(kept(b)).toEqual([])
  })

  it('is dropped after a day, and past a hundred the oldest go', () => {
    const b = bed([])
    const now = Date.now()
    b.space.waitingNotes.add({ id: 'old', text: 'old', label: 'l', at: now - 25 * 3_600_000 })
    expect(kept(b)).toEqual([])
    for (let i = 0; i < 101; i++) b.space.waitingNotes.add({ id: String(i), text: `n${String(i)}`, label: 'l', at: now })
    expect(kept(b)).toHaveLength(100)
    expect(kept(b)[0]).toBe('n1')
    b.chat.pruneOlderThan(now + 1)
    expect(kept(b)).toEqual([])
  })
})
