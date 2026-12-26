import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ChatManager } from '../../src/main/chat/chatManager'
import { stubAccounts } from '../fixtures/launchAccounts'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { at } from '../contract/must'
import { claudeChatOf } from '../fixtures/claudeChatOf'

/**
 * The real ChatManager — a login shell running "claude" with the chat flags — against
 * tests/fixtures/fake-claude-chat.mjs, which speaks the same stream-json protocol as claude 2.1.286.
 */
const FAKE = resolve(__dirname, '../fixtures/fake-claude-chat.mjs')
const SESSION = asSessionId('11111111-2222-3333-4444-555555555555')

let manager: ChatManager | null = null
let dir: string | null = null
afterEach(async () => {
  await manager?.stopAll()
  if (dir !== null) rmSync(dir, { recursive: true, force: true })
  manager = null
  dir = null
})

/** Nothing but the reply being streamed differs. */
const onlyTextGrew = (before: ChatState, now: ChatState): boolean =>
  (Object.keys(now) as (keyof ChatState)[]).every((k) => k === 'seq' || k === 'streaming' || now[k] === before[k])

function start(): { states: ChatState[]; stamps: number[]; until: (pred: (s: ChatState) => boolean) => Promise<ChatState> } {
  dir = mkdtempSync(join(tmpdir(), 'apiary-chat-'))
  const states: ChatState[] = []
  const stamps: number[] = []
  const waiters: { pred: (s: ChatState) => boolean; resolve: (s: ChatState) => void }[] = []
  manager = new ChatManager({
    chatOf: claudeChatOf({ claudeBin: () => FAKE, accounts: stubAccounts() }),
    accounts: stubAccounts(),
    onChange: (s) => {
      states.push(s)
      stamps.push(Date.now())
      for (const w of [...waiters]) if (w.pred(s)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(s) }
    },
  })
  manager.start(SESSION, dir)
  const until = (pred: (s: ChatState) => boolean): Promise<ChatState> => {
    const last = states[states.length - 1]
    if (last !== undefined && pred(last)) return Promise.resolve(last)
    return new Promise((r) => waiters.push({ pred, resolve: r }))
  }
  return { states, stamps, until }
}

const textOf = (s: ChatState): string[] =>
  s.live.flatMap((m) => m.blocks).map((b) => (b.type === 'text' ? b.text : b.type === 'tool_result' ? b.content : ''))

describe('ChatManager', () => {
  it('a chat is seen as running before start returns', () => {
    // `start()` below calls `manager.start` and returns without waiting for anything.
    start()
    expect(manager?.has(SESSION)).toBe(true)
    expect(manager?.state(SESSION)).toMatchObject({ sessionId: SESSION })
  })

  it('emits streamed text at most every ~120 ms, and the text arrives intact', async () => {
    const { states, stamps, until } = start()
    manager!.send(SESSION, 'slow')
    // An answer to a request goes out at once, with whatever text has come since the last emit.
    for (const [word, mode] of [['word8 ', 'plan'], ['word14 ', 'acceptEdits']] as const) {
      await expect.poll(() => manager!.state(SESSION)?.streaming?.text ?? '', { interval: 5, timeout: 10_000 }).toContain(word)
      manager!.setPermissionMode(SESSION, mode)
    }
    const reached = await until((s) => (s.streaming?.text ?? '').includes('word30 '))
    const text = reached.streaming?.text ?? ''
    expect(text.startsWith('word0 word1 word2 ')).toBe(true)
    // Between two states that only grew the streamed text, a fresh emit never comes sooner than the interval (less scheduling slack).
    const gaps: number[] = []
    for (let i = 1; i < states.length; i++) {
      const before = at(states, i - 1)
      const now = at(states, i)
      const prev = before.streaming?.text ?? ''
      if (prev.length > 0 && onlyTextGrew(before, now) && (now.streaming?.text ?? '').startsWith(prev) && now.streaming!.text !== prev) gaps.push(at(stamps, i) - at(stamps, i - 1))
    }
    expect(gaps.length).toBeGreaterThan(3)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(100)
    manager!.interrupt(SESSION)
  }, 20000)
  it('a message sent while the chat is being stopped is refused, not written to a claude that will never read it', async () => {
    const { until } = start()
    manager!.send(SESSION, 'hello')
    await until((s) => s.status === 'idle' && s.live.length >= 2)
    const stopped = manager!.stop(SESSION)
    expect(() => { manager!.send(SESSION, 'late') }).toThrow(/stopped/)
    await stopped
  }, 20000)

  it('sends a message and streams the reply into live messages, ending idle', async () => {
    const { states, until } = start()
    // Long enough that the reply is still being written when a 120 ms emit comes round.
    const message = 'hello there ' + Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ')
    manager!.send(SESSION, message)
    const done = await until((s) => s.status === 'idle' && s.live.length >= 2)
    expect(textOf(done)).toEqual([message, `You said: ${message}`])
    expect(done.model).toBe('claude-fake-1')
    expect(done.contextWindow).toBe(200000)
    // The reply was seen being written before it was whole.
    expect(states.some((s) => (s.streaming?.text ?? '').startsWith('You said'))).toBe(true)
  }, 20000)

  it('asks for permission, and runs the tool once it is allowed', async () => {
    const { until } = start()
    manager!.send(SESSION, 'this needs permission')
    const asking = await until((s) => s.permissions.length === 1)
    expect(at(asking.permissions, 0)).toMatchObject({ toolName: 'Bash', description: 'Print a marker', canAlwaysAllow: true })
    const { requestId } = at(asking.permissions, 0)
    expect(manager!.respond(SESSION, requestId, { behavior: 'allow' })).toBe('taken')
    expect(manager!.respond(SESSION, requestId, { behavior: 'allow' })).toBe('gone')
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('The command ran.'))
    expect(done.permissions).toEqual([])
    expect(textOf(done)).toContain('fake-ran')
  }, 20000)

  it('a denied tool is not run, and Claude is told', async () => {
    const { until } = start()
    manager!.send(SESSION, 'permission please')
    const asking = await until((s) => s.permissions.length === 1)
    manager!.respond(SESSION, at(asking.permissions, 0).requestId, { behavior: 'deny', message: 'not now' })
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('Understood, I did not run it.'))
    expect(textOf(done)).toContain('not now')
  }, 20000)

  it('shows an MCP server\'s form, and sends back only its own fields when accepted, with a default for one left out', async () => {
    const { until } = start()
    manager!.send(SESSION, 'elicit me')
    const asking = await until((s) => s.elicitations.length === 1)
    expect(at(asking.elicitations, 0)).toMatchObject({ serverName: 'apiary-playbooks', message: 'Which runner should e2e run on?' })
    manager!.answerElicitation(SESSION, at(asking.elicitations, 0).requestId, { action: 'accept', content: { runner: 'mine', extra: 'dropped' } })
    const done = await until((s) => s.status === 'idle' && textOf(s).some((t) => t.startsWith('ELICITED')))
    expect(done.elicitations).toEqual([])
    expect(textOf(done)).toContain('ELICITED accept {"runner":"mine"}')
  }, 20000)

  it('a declined form says so, and a form still waiting goes when the process ends', async () => {
    const { until } = start()
    manager!.send(SESSION, 'elicit me')
    const asking = await until((s) => s.elicitations.length === 1)
    manager!.answerElicitation(SESSION, at(asking.elicitations, 0).requestId, { action: 'decline' })
    await until((s) => s.status === 'idle' && textOf(s).includes('ELICITED decline {}'))
    manager!.send(SESSION, 'elicit me')
    await until((s) => s.elicitations.length === 1)
    await manager!.stop(SESSION)
    const ended = await until((s) => s.status === 'exited')
    expect(ended.elicitations).toEqual([])
  }, 20000)

  it('stops a reply part-way when interrupted', async () => {
    const { until } = start()
    manager!.send(SESSION, 'go slow')
    await until((s) => (s.streaming?.text ?? '').length > 0)
    manager!.interrupt(SESSION)
    const done = await until((s) => s.status === 'idle')
    expect(textOf(done)).toContain('[Request interrupted by user]')
  }, 20000)

  it('Stop ends a chat left busy with no turn running, which claude answers with no result', async () => {
    const { until } = start()
    manager!.send(SESSION, '/silent')
    await until((s) => s.status === 'busy')
    manager!.interrupt(SESSION)
    const done = await until((s) => s.status === 'idle')
    expect(done.turnStartedAt).toBeNull()
    expect(done.streaming).toBeNull()
  }, 20000)

  it('a message sent while Claude is still answering waits as queued, then joins that turn and keeps it busy until answered', async () => {
    const { states, until } = start()
    // "linger" holds the turn open until the second message joins it, so it cannot end first.
    manager!.send(SESSION, 'linger first')
    await until((s) => (s.streaming?.text ?? '') !== '')
    manager!.send(SESSION, 'second')
    // Shown as waiting until Claude takes it in…
    expect(manager!.state(SESSION)?.queued.map((q) => q.text)).toEqual(['second'])
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('You said: second'))
    // …then it is part of the conversation, where Claude read it, and no longer waiting.
    expect(textOf(done)).toEqual(['linger first', 'You said: linger first', 'second', 'You said: second'])
    expect(done.queued).toEqual([])
    // Between the first answer and the second, it never looked finished.
    const firstAnswered = states.findIndex((s) => textOf(s).includes('You said: linger first'))
    const secondAnswered = states.findIndex((s) => textOf(s).includes('You said: second'))
    expect(states.slice(firstAnswered, secondAnswered).every((s) => s.status === 'busy')).toBe(true)
  }, 20000)

  it('an interrupt while a lingering turn is held open ends it as interrupted, not as a normal answer', async () => {
    const { until } = start()
    manager!.send(SESSION, 'linger hold')
    // The whole reply has streamed, so the turn is in its hold, not still streaming words.
    await until((s) => s.streaming?.text === 'You said: linger hold')
    manager!.interrupt(SESSION)
    const done = await until((s) => s.status === 'idle')
    expect(textOf(done)).toContain('[Request interrupted by user]')
    expect(textOf(done)).not.toContain('You said: linger hold')
  }, 20000)

  it('a message that joins a lingering turn does not hold it open again', async () => {
    const { until } = start()
    manager!.send(SESSION, 'linger first')
    await until((s) => (s.streaming?.text ?? '') !== '')
    manager!.send(SESSION, 'second linger')
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('You said: second linger'))
    expect(done.queued).toEqual([])
  }, 20000)

  it('Send now interrupts the reply a queued message waits on, then sends that message, which is answered', async () => {
    const { until } = start()
    manager!.send(SESSION, 'slow')
    await until((s) => (s.streaming?.text ?? '') !== '')
    manager!.send(SESSION, 'hello queued')
    const queued = manager!.state(SESSION)?.queued ?? []
    expect(queued.map((q) => q.text)).toEqual(['hello queued'])
    manager!.sendNow(SESSION, at(queued, 0).id)
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('You said: hello queued'))
    expect(done.queued).toEqual([])
    expect(textOf(done)).toEqual(['slow', '[Request interrupted by user]', 'hello queued', 'You said: hello queued'])
  }, 20000)

  it('a queued message that an interrupt left unsent stays queued, and Send now sends it as a turn of its own', async () => {
    const { until } = start()
    manager!.send(SESSION, 'slow')
    await until((s) => (s.streaming?.text ?? '') !== '')
    manager!.send(SESSION, 'hello queued')
    manager!.interrupt(SESSION)
    const stopped = await until((s) => s.status === 'idle' && textOf(s).includes('[Request interrupted by user]'))
    expect(stopped.queued.map((q) => q.text)).toEqual(['hello queued'])
    manager!.sendNow(SESSION, at(stopped.queued, 0).id)
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('You said: hello queued'))
    expect(done.queued).toEqual([])
  }, 20000)

  it('knows how full the context is from the start, before any turn has ended', async () => {
    const { until } = start()
    const known = await until((s) => s.contextWindow !== null)
    expect(known).toMatchObject({ contextUsed: 4010, contextWindow: 200000 })
  }, 20000)

  it('reports background tasks, and a turn a finished task starts on its own is busy, then says how long it took', async () => {
    const { states, until } = start()
    manager!.send(SESSION, 'run it in the background')
    const started = await until((s) => s.status === 'idle' && (s.backgroundTasks?.length ?? 0) === 1)
    expect(at(started.backgroundTasks ?? [], 0).description).toBe('Sleep, then say done')
    expect(started.lastTurn?.durationMs).toBe(1234)
    const idleAt = states.length
    // Nothing is sent: the task finishing is what starts the next turn.
    const done = await until((s) => s.status === 'idle' && textOf(s).includes('The background task finished.'))
    expect(done.backgroundTasks).toEqual([])
    expect(states.slice(idleAt).some((s) => s.status === 'busy' && s.turnStartedAt !== null)).toBe(true)
  }, 20000)

  it('stopping ends the process cleanly, with no error', async () => {
    const { until } = start()
    manager!.send(SESSION, 'hi')
    await until((s) => s.status === 'idle' && s.live.length >= 2)
    await manager!.stop(SESSION)
    const stopped = await until((s) => s.status === 'exited')
    expect(stopped.error).toBeNull()
    expect(manager!.has(SESSION)).toBe(false)
  }, 20000)
})

describe('ChatManager: model and effort', () => {
  it('knows claude\'s model list, the model really running and its effort, and changes both', async () => {
    const { until } = start()
    const listed = await until((s) => s.models !== null)
    expect(listed.models!.map((m) => m.displayName)).toEqual(['Default (recommended)', 'Fake 1', 'Fast 2'])
    expect(at(listed.models!, 2).efforts).toEqual([])
    manager!.send(SESSION, 'hi')
    await until((s) => s.model === 'claude-fake-1' && s.effort === 'medium')
    manager!.setEffort(SESSION, 'high')
    await until((s) => s.effort === 'high')
    manager!.setModel(SESSION, 'fast')
    const switched = await until((s) => s.model === 'claude-fast-2')
    expect(switched.effort).toBe('high')
  }, 20000)

  it('stays idle when the model is changed with no turn running', async () => {
    const { until } = start()
    await until((s) => s.models !== null)
    manager!.setModel(SESSION, 'fast')
    const switched = await until((s) => s.model === 'claude-fast-2')
    expect(switched.live, 'claude said the model changed').toHaveLength(1)
    expect(switched.status).toBe('idle')
  }, 20000)
})

describe('ChatManager: commands and /clear', () => {
  it('lists claude\'s slash commands, and follows /clear onto the new session it starts', async () => {
    const { until } = start()
    const listed = await until((s) => s.commands !== null)
    expect(listed.commands!.map((c) => c.name)).toEqual(['clear', 'compact', 'context'])
    manager!.send(SESSION, '/clear')
    const moved = await until((s) => s.previousSessionId === SESSION)
    expect(moved.sessionId).not.toBe(SESSION)
    expect(manager!.has(moved.sessionId)).toBe(true)
    expect(manager!.has(SESSION)).toBe(false)
    manager!.send(moved.sessionId, 'after')
    const after = await until((s) => s.status === 'idle' && textOf(s).includes('You said: after'))
    expect(after.sessionId).toBe(moved.sessionId)
  }, 20000)
})
