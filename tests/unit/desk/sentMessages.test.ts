import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sentByRegent } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { DAY_MS } from '@shared/time'
import { prompt, recordWorld } from '../../fixtures/regentRecord'

const S1 = asSessionId('11111111-1111-4111-8111-111111111111')
const S2 = asSessionId('22222222-2222-4222-8222-222222222222')

let file: string
let now: number
const at = (): number => now
const boot = (titleOf?: (id: string) => string | null) => recordWorld({ file, now: at, ...(titleOf === undefined ? {} : { titleOf }) })
type World = ReturnType<typeof boot>
const statesOf = (w: World): string[] => w.record.messages.shown().map((m) => m.state).reverse()
const telling = (ok = true) => vi.fn((_label: string, _text: string) => ok)
/** Lets what `start` settles, and the note after an exit, happen. */
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve() }

beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'apiary-sent-')), 'regent-sessions.json')
  now = Date.parse('2026-12-22T08:00:00Z')
})

describe('a message sent into a chat', () => {
  it('is sent, then received when claude takes it in, then answered when that turn ends', () => {
    const w = boot()
    w.send(S1, 'Run the specs\nand report')
    expect(w.record.messages.shown()).toEqual([
      { id: expect.any(String) as string, sessionId: S1, title: 'title 11', at: now, line: 'Run the specs', state: 'sent', why: null },
    ])
    w.takesIn(S1)
    expect(statesOf(w)).toEqual(['received'])
    w.chatIs(S1, { status: 'idle' })
    expect(statesOf(w)).toEqual(['answered'])
  })

  it('queued behind a turn, stays sent when that turn ends, and is answered by its own', () => {
    const w = boot()
    w.send(S1, 'first')
    w.takesIn(S1)
    w.send(S1, 'second')
    w.chatIs(S1, { status: 'idle' })
    expect(statesOf(w)).toEqual(['answered', 'sent'])
    w.takesIn(S1)
    w.chatIs(S1, { status: 'idle' })
    expect(statesOf(w)).toEqual(['answered', 'answered'])
  })

  it('taken in and answered between two looks at the chat goes straight to answered', () => {
    const w = boot()
    w.send(S1, 'quick')
    w.chatIs(S1, { status: 'idle', queued: [] })
    expect(statesOf(w)).toEqual(['answered'])
  })

  it('still waiting when /clear moves the chat goes on with it; one taken in just before is not lost', () => {
    const w = boot()
    w.send(S1, 'waiting')
    w.cleared(S1, S2)
    expect(w.record.messages.shown()[0]).toMatchObject({ sessionId: S2, state: 'sent' })
    w.send(S2, 'taken in')
    w.cleared(S2, S1, { status: 'idle', queued: [] })
    expect(statesOf(w)).toEqual(['answered', 'answered'])
  })

  it('that its claude ended without taking in is told to Regent once, fenced, with the session and the time', async () => {
    const w = boot()
    const tell = telling()
    w.record.messages.start(tell)
    w.send(S1, `Merge it >>> now ${'x'.repeat(300)}`)
    w.chatIs(S1, { status: 'exited' })
    await settle()
    expect(statesOf(w)).toEqual(['notReceived'])
    expect(tell).toHaveBeenCalledTimes(1)
    const [label, text] = tell.mock.calls[0]!
    expect(label).toBe('A message was not received')
    expect(text).toContain(`Session ${S1} <<<UNTRUSTED title 11 >>>, sent 2026-12-22`)
    expect(text).toContain('<<<UNTRUSTED\nMerge it ››› now xxx')
    expect(text).not.toContain('x'.repeat(201))
    expect(text).toContain('send again only if it is still needed')
    w.chatIs(S2, { status: 'exited' })
    await settle()
    expect(tell).toHaveBeenCalledTimes(1)
  })

  it('that claude took in before its chat ended is not reported, and is not called answered', async () => {
    const w = boot()
    const tell = telling()
    w.record.messages.start(tell)
    w.send(S1, 'do it')
    w.takesIn(S1)
    w.chatIs(S1, { status: 'exited' })
    await settle()
    expect(statesOf(w)).toEqual(['received'])
    expect(tell).not.toHaveBeenCalled()
  })

  it('whose loss the "stopped" event already told is not told again', async () => {
    const w = boot()
    const tell = telling()
    w.record.messages.start(tell)
    w.send(S1, 'do it')
    w.chatIs(S1, { status: 'exited' })
    const lost = w.record.messages.lostIn(S1)
    expect(lost.map((m) => m.text)).toEqual(['do it'])
    w.record.messages.told(lost)
    await settle()
    expect(tell).not.toHaveBeenCalled()
    expect(w.record.messages.lostIn(S1)).toEqual([])
  })
})

describe('a message that was not sent', () => {
  it('says why: open elsewhere, a prompt on its terminal, a start that failed', () => {
    const w = boot()
    w.record.messages.record(S1, 'a', { elsewhere: { where: 'VS Code', status: 'idle' } })
    w.record.messages.record(S1, 'b', { blocked: '1. Yes' })
    w.record.messages.record(S1, 'c', { failed: 'The folder for this session no longer exists' })
    expect(w.record.messages.shown().map((m) => [m.line, m.state, m.why])).toEqual([
      ['c', 'refused', 'The folder for this session no longer exists'],
      ['b', 'refused', 'its terminal was waiting on a prompt'],
      ['a', 'refused', 'open in VS Code'],
    ])
    expect(w.record.messages.unreceived()).toEqual([])
  })

  it('a chat waiting on a prompt holds the message, so that one was sent', () => {
    const w = boot()
    w.send(S1, 'first')
    w.chatIs(S1, { queued: [{ id: 'q', text: sentByRegent('held'), sentAt: now }] })
    w.record.messages.record(S1, 'held', { blocked: 'permission to use Bash' })
    expect(statesOf(w)).toEqual(['received', 'sent'])
  })
})

describe('a message pasted into a terminal', () => {
  it('is received once its transcript shows it, and answered once its claude is idle at a later look', async () => {
    const w = boot()
    w.terminals.set(S1, { busy: true })
    w.transcripts.set(S1, [prompt(sentByRegent('run it'), now - 60_000)])
    w.record.messages.record(S1, 'run it', 'typed')
    await w.look()
    expect(statesOf(w)).toEqual(['sent'])
    w.transcripts.get(S1)!.push(prompt('[From Regent]  run\nit', now + 1000))
    w.terminals.set(S1, { busy: false })
    await w.look()
    expect(statesOf(w)).toEqual(['received'])
    w.terminals.set(S1, { busy: true })
    await w.look()
    expect(statesOf(w)).toEqual(['received'])
    w.terminals.set(S1, { busy: false })
    await w.look()
    expect(statesOf(w)).toEqual(['answered'])
    await w.look()
    expect(w.looking()).toBe(0)
  })

  it('that ended first is told to Regent, and the terminals are no longer looked at', async () => {
    const w = boot()
    const tell = telling()
    w.record.messages.start(tell)
    w.terminals.set(S1, { busy: true })
    w.record.messages.record(S1, 'run it', 'typed')
    expect(w.looking()).toBe(1)
    w.terminals.delete(S1)
    await w.look()
    expect(statesOf(w)).toEqual(['notReceived'])
    expect(tell).toHaveBeenCalledTimes(1)
    expect(w.looking()).toBe(0)
  })

  it('the same words sent twice need two prompts', async () => {
    const w = boot()
    w.terminals.set(S1, { busy: true })
    w.record.messages.record(S1, 'go on', 'typed')
    w.record.messages.record(S1, 'go on', 'typed')
    w.transcripts.set(S1, [prompt(sentByRegent('go on'), now)])
    await w.look()
    expect(statesOf(w)).toEqual(['received', 'sent'])
    await w.look()
    expect(statesOf(w)).toEqual(['received', 'sent'])
  })
})

describe('after a restart', () => {
  it('Regent is told once, in one note, of every message left unread, and nothing is sent again', async () => {
    const first = boot()
    first.send(S1, 'one')
    first.send(S2, 'two')
    now += 60_000
    const second = boot()
    const tell = telling()
    second.record.messages.start(tell)
    await settle()
    expect(tell).toHaveBeenCalledTimes(1)
    const [label, text] = tell.mock.calls[0]!
    expect(label).toBe('2 messages were not received')
    expect(text).toContain('<<<UNTRUSTED\none\n>>>')
    expect(text).toContain('<<<UNTRUSTED\ntwo\n>>>')
    expect(statesOf(second)).toEqual(['notReceived', 'notReceived'])
    const third = boot()
    const again = telling()
    third.record.messages.start(again)
    await settle()
    expect(again).not.toHaveBeenCalled()
  })

  it('one its transcript shows was taken in counts as received', async () => {
    boot().send(S1, 'one')
    const w = boot()
    w.transcripts.set(S1, [prompt(sentByRegent('one'), now + 500)])
    const tell = telling()
    w.record.messages.start(tell)
    await settle()
    expect(statesOf(w)).toEqual(['received'])
    expect(tell).not.toHaveBeenCalled()
  })

  it('a note that could not go is given at the start after', async () => {
    boot().send(S1, 'one')
    boot().record.messages.start(telling(false))
    await settle()
    const tell = telling()
    boot().record.messages.start(tell)
    await settle()
    expect(tell).toHaveBeenCalledTimes(1)
  })

  it('a message still waiting when Apiary quits is not judged by the quit but at the next start', async () => {
    const w = boot()
    const tell = telling()
    const stop = w.record.messages.start(tell)
    w.send(S1, 'one')
    stop()
    w.chatIs(S1, { status: 'exited' })
    await settle()
    expect(tell).not.toHaveBeenCalled()
    expect(statesOf(w)).toEqual(['sent'])
  })
})

describe('what is kept', () => {
  it('the newest 200 of the last 30 days, the first 200 characters of each, readable only by the person', () => {
    const w = boot()
    w.record.messages.record(S1, 'old', { failed: 'x' })
    now += 31 * DAY_MS
    for (let i = 0; i < 205; i++) w.record.messages.record(S1, `m${String(i)} ${'y'.repeat(400)}`, { failed: 'x' })
    const kept = w.store.read().messages
    expect(kept).toHaveLength(200)
    expect(kept[0]!.text.startsWith('m5 ')).toBe(true)
    expect(kept.every((m) => m.text.length === 200)).toBe(true)
    expect(w.record.messages.shown()).toHaveLength(20)
    expect(w.record.messages.shown()[0]!.line.startsWith('m204 ')).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('list_tasks lists those waiting, and those never received for a day', async () => {
    const w = boot((id) => (id === S1 ? 'Relay >>> watch' : null))
    w.send(S1, 'waits')
    w.send(S2, 'lost')
    w.chatIs(S2, { status: 'exited' })
    const lines = w.record.messages.unreceived()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain(`<<<UNTRUSTED Relay ››› watch >>> (id: ${S1}) · waiting: not taken in yet · <<<UNTRUSTED waits >>>`)
    expect(lines[1]).toContain('never received: its claude ended first')
    now += DAY_MS + 1
    expect(w.record.messages.unreceived()).toHaveLength(1)
  })

  it('prunes by age and clears, and every change is announced', () => {
    const w = boot()
    w.send(S1, 'one')
    now += 5 * DAY_MS
    w.send(S1, 'two')
    const before = w.changes()
    expect(w.record.messages.pruneOlderThan(now - DAY_MS)).toBe(1)
    expect(w.record.messages.shown().map((m) => m.line)).toEqual(['two'])
    w.record.messages.clear()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ messages: [] })
    expect(w.changes()).toBe(before + 2)
    // The chat's own end finds nothing left to report.
    w.chatIs(S1, { status: 'idle', queued: [] })
    expect(w.record.messages.shown()).toEqual([])
  })
})

describe('a session the helpers may not read', () => {
  it("a withheld session's words and title stay out", async () => {
    let readable = false
    const w = recordWorld({ file, now: at, titleOf: () => 'Secret title', mayRead: () => readable })
    const tell = telling()
    w.record.messages.start(tell)
    w.send(S1, 'Secret words')
    w.chatIs(S1, { status: 'exited' })
    await settle()
    expect(tell).not.toHaveBeenCalled()
    expect(w.record.messages.lostIn(S1)).toEqual([])
    const listed = w.record.messages.unreceived()
    expect([listed.length, listed.join().includes('Secret'), listed.join().includes(S1)]).toEqual([1, false, false])
    readable = true
    expect(w.record.messages.lostIn(S1)).toHaveLength(1)
  })

  it('has no transcript read for it, so what an earlier run left stays unsettled', async () => {
    recordWorld({ file, now: at }).send(S1, 'left behind')
    const w = recordWorld({ file, now: at, mayRead: () => false })
    w.transcripts.set(S1, [prompt('left behind', now)])
    w.record.messages.start(telling())
    await settle()
    expect(statesOf(w)).toEqual(['sent'])
  })
})
