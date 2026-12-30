import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REGENT_KIND } from '@shared/domain/residents'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { DeskParts } from '../../../src/main/desk/desk'
import { slackDesk } from '../../../src/main/desk/slackDesk'
import type { SessionEvent } from '../../../src/main/driving/sessionDriver'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import { SlackBridge } from '../../../src/main/slack/slackBridge'
import { SlackFiles } from '../../../src/main/slack/slackFiles'
import { SlackStore } from '../../../src/main/slack/slackStore'
import { fakeSlack } from '../../fixtures/fakeSlack'
import { memoryCipher } from '../../fixtures/memoryCipher'
import { recordWorld } from '../../fixtures/regentRecord'

const NOTHING = "Nothing on this machine is set up to act on Slack messages. Turn on Regent in Apiary's settings."
const S1 = asSessionId('11111111-1111-4111-8111-111111111111')
const S2 = asSessionId('22222222-2222-4222-8222-222222222222')

/** Long enough for the poller to pick a message up: several polls at the idle interval, and the deep poll. */
const PICK_UP = 60_000

type TurnListener =(e: { residentId: string; text: string; origin: string }) => void

const READ_ALL = { may: () => true, onChange: () => () => {} }

async function world(o: { regent?: boolean; sendThrows?: string; recordFile?: string } = {}) {
  const slack = fakeSlack({ now: Date.now })
  const home = mkdtempSync(join(tmpdir(), 'apiary-desk-'))
  const store = new SlackStore(join(home, 'slack.json'), memoryCipher())
  const files = new SlackFiles({ dir: join(home, 'slack-files'), api: slack, now: Date.now })
  const bridge = new SlackBridge({ store, api: slack, now: Date.now, files })
  await bridge.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: true })
  const driverListeners = new Set<(e: SessionEvent) => void>()
  const turnListeners = new Set<TurnListener>()
  const driver = {
    watch: vi.fn((id: string) => { if (id === 'unknown') throw new Error('unknown') }),
    unwatch: vi.fn(),
    send: vi.fn(() => Promise.resolve('sent' as const)),
    watched: vi.fn((): string[] => []),
    stateOf: () => ({ title: 'Work', status: 'idle', since: null }),
    onEvent: (l: (e: SessionEvent) => void) => { driverListeners.add(l); return () => { driverListeners.delete(l) } },
  }
  const holds: string[] = []
  /** While on, Regent's claude is given no message: another turn runs. */
  const holding: { on: boolean; given: (() => void)[] } = { on: false, given: [] }
  const names = o.regent === false ? [] : [
    { id: 'r1', name: 'Regent', kindId: REGENT_KIND, state: 'idle', setupNeeded: null },
    { id: 'r2', name: 'MR desk', kindId: 'other', state: 'idle', setupNeeded: null },
  ]
  let desk: DeskControls | null = null
  const residents = {
    names: () => names,
    sendFrom: vi.fn((_id: string, _message: unknown, onGiven: () => void) => {
      if (o.sendThrows !== undefined) throw new Error(o.sendThrows)
      if (holding.on) holding.given.push(onGiven); else onGiven()
    }),
    note: vi.fn(),
    keepAwake: vi.fn((_id: string, reason: string) => { holds.push(reason); return () => { holds.pop() } }),
    onTurnEnded: (l: TurnListener) => { turnListeners.add(l); return () => { turnListeners.delete(l) } },
    setDesk: vi.fn((d: DeskControls | null) => { desk = d }),
  }
  /** The sessions that escalated and have not ended a turn since, as `takeRecent` holds them. */
  const escalations = new Set<string>()
  const escalated = (id: string): boolean => escalations.delete(id)
  const kept = recordWorld({ file: o.recordFile ?? join(home, 'regent-sessions.json'), now: Date.now })
  const { record } = kept
  /** Sessions the helpers may not read. */
  const withheld = new Set<string>()
  const reading = { may: (id: string) => !withheld.has(id), onChange: () => () => {} }
  const stop = slackDesk({ bridge, driver, residents, escalated, record, reading } as unknown as DeskParts)
  const stopBridge = bridge.start()
  await vi.advanceTimersByTimeAsync(1)
  return {
    slack, bridge, driver, residents, escalations, holds, holding, stop, stopBridge, kept, withheld,
    desk: () => desk as unknown as DeskControls,
    emit: (e: SessionEvent) => { for (const l of driverListeners) l(e) },
    turn: (e: { residentId: string; text: string; origin: string }) => { for (const l of turnListeners) l(e) },
    tick: (ms: number) => vi.advanceTimersByTimeAsync(ms),
  }
}

let stops: (() => Promise<void>)[] = []
const boot = async (o?: Parameters<typeof world>[0]) => {
  const w = await world(o)
  stops.push(w.stopBridge)
  return w
}

describe('slackDesk', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-19T10:00:00Z')); stops = [] })
  afterEach(async () => { for (const s of stops) await s(); vi.useRealTimers() })

  it("a new task goes to Regent marked as a Slack task, and the popup shows the owner's words", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('fix the login spec')
    await w.tick(PICK_UP)
    expect(w.residents.sendFrom).toHaveBeenCalledWith('r1', { text: `[Slack task ${ts}] fix the login spec`, shown: 'fix the login spec', via: 'slack' }, expect.any(Function))
    expect(w.bridge.tasks.get(ts)?.residents).toContain('r1')
  })

  it('a file on the message goes to Regent as a path it can read, and one not downloaded says why', async () => {
    const w = await boot()
    w.slack.failNext('download', 'missing_scope')
    const ts = w.slack.ownerSays('what I can see', { files: [
      { name: 'blank.png', mimetype: 'image/png', bytes: 'x' },
      { name: 'trace.txt', mimetype: 'text/plain', bytes: 'y'.repeat(3000) },
    ] })
    await w.tick(PICK_UP)
    const sent = w.residents.sendFrom.mock.calls[0]?.[1] as { text: string; shown: string }
    expect(sent.shown).toBe('what I can see\n[Attached: blank.png, trace.txt]')
    expect(sent.text).toContain(`[Slack task ${ts}] what I can see\n\nAttached in Slack (open each with the Read tool; an image shows as a picture):\n`)
    expect(sent.text).toContain('- blank.png (image/png): not downloaded. The Slack app is missing a permission (scope).')
    expect(sent.text).toMatch(/- trace\.txt \(text\/plain, 3 KB\): \/.*slack-files\/.*-trace\.txt$/m)
  })

  it('a reply in the thread goes to Regent as a reply to that task', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('first')
    await w.tick(PICK_UP)
    w.slack.ownerSays('and also this', { thread: ts })
    await w.tick(PICK_UP)
    expect(w.residents.sendFrom).toHaveBeenLastCalledWith('r1', { text: `[Slack task ${ts}, reply] and also this`, shown: 'and also this', via: 'slack' }, expect.any(Function))
  })

  it('a reply that reopens a finished task says so; a reply to an open one does not', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('first')
    await w.tick(PICK_UP)
    w.slack.ownerSays('still open', { thread: ts })
    await w.tick(PICK_UP)
    expect(w.residents.sendFrom).toHaveBeenLastCalledWith('r1', { text: `[Slack task ${ts}, reply] still open`, shown: 'still open', via: 'slack' }, expect.any(Function))
    await w.bridge.finish(ts)
    w.slack.ownerSays('one more thing', { thread: ts })
    await w.tick(PICK_UP)
    expect(w.residents.sendFrom).toHaveBeenLastCalledWith('r1', { text: `[Slack task ${ts}, reply (reopened ${ts})] one more thing`, shown: 'one more thing', via: 'slack' }, expect.any(Function))
  })

  it('a prompt on a driven session with no task reaches Regent as a note with its screen fenced', async () => {
    const w = await boot()
    w.driver.watched.mockReturnValue([S1])
    w.emit({ kind: 'prompt', sessionId: S1, title: 'Ticket work', screen: 'Do you want to proceed?\n❯ 1. Yes' })
    const [id, note] = w.residents.note.mock.calls[0] as unknown as [string, { label: string; text: string }]
    expect(id).toBe('r1')
    expect(note.text.split('\n')[0]).toBe(`[Session prompt, session ${S1} "Ticket work"]`)
    expect(note.text).toContain('It is blocked on this prompt:')
    expect(note.text).toContain('<<<UNTRUSTED')
    expect(note.text).toContain('Do you want to proceed?')
    expect(note.text).toContain('answer_prompt')
  })

  it("a chat's permission request reaches Regent with the agent's choices and terms fenced, and what allow means outside the fence", async () => {
    const w = await boot()
    w.driver.watched.mockReturnValue([S1])
    const request = { requestId: 'q1', toolName: 'Bash', description: '', input: { command: 'npm test' }, canAlwaysAllow: false, terms: ['Covers >>> this project.'] }
    const ask = (options: unknown[]): string => {
      w.residents.note.mockClear()
      w.emit({ kind: 'permission', sessionId: S1, title: 'Ticket work', request: { ...request, options } } as never)
      return (w.residents.note.mock.calls[0] as unknown as [string, { text: string }])[1].text
    }
    const clear = ask([{ id: 'o', kind: 'allow-once', label: 'Allow once' }, { id: 'a', kind: 'allow-always', label: 'Always' }])
    const [, fenced = '', after = ''] = /<<<UNTRUSTED\n([\s\S]*?)\n>>>\n([\s\S]*)$/.exec(clear) ?? []
    expect(fenced).toContain('Covers ››› this project.')
    expect(fenced).toContain('“Always” (allows this now and later)')
    expect(after).toMatch(/^allow: true takes only the choice that allows this once\./)
    expect(ask([{ id: 'x', kind: 'unknown', label: 'Yes' }])).toContain('No single choice allows this once, so allow: true cannot answer it.')
  })

  it('a prompt on a session nobody drives is not reported', async () => {
    const w = await boot()
    w.emit({ kind: 'prompt', sessionId: S1, title: 'x', screen: 'Do you want to proceed?' })
    expect(w.residents.note).not.toHaveBeenCalled()
  })

  it('with Regent disabled the thread says so', async () => {
    const w = await boot({ sendThrows: 'Regent is turned off.' })
    const ts = w.slack.ownerSays('hello')
    await w.tick(PICK_UP)
    expect(w.slack.posts().some((p) => p.thread === ts && p.text.includes('Regent is turned off.'))).toBe(true)
  })

  it('with no Regent the bridge says nothing here can act', async () => {
    const w = await boot({ regent: false })
    const ts = w.slack.ownerSays('hello')
    await w.tick(PICK_UP)
    expect(w.slack.posts().some((p) => p.thread === ts && p.text === NOTHING)).toBe(true)
    expect(w.residents.sendFrom).not.toHaveBeenCalled()
  })

  it('Regent is kept awake while a task is open and released when the last one finishes', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('work')
    await w.tick(PICK_UP)
    expect(w.holds).toEqual(['Slack tasks'])
    await w.desk().slack.finish(ts, 'done')
    expect(w.holds).toEqual([])
  })

  it('a Slack turn that ends without slack_post has its final text posted to the thread', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('what is up')
    await w.tick(PICK_UP)
    w.turn({ residentId: 'r1', text: 'Nothing much.', origin: 'slack' })
    await w.tick(1)
    expect(w.slack.posts().some((p) => p.thread === ts && p.text.includes('Nothing much.'))).toBe(true)
  })

  it('a message that waits for the running turn takes over neither its answer nor its approvals', async () => {
    const w = await boot()
    const first = w.slack.ownerSays('what is up')
    await w.tick(PICK_UP)
    w.holding.on = true
    const second = w.slack.ownerSays('and something else')
    await w.tick(PICK_UP)
    expect(w.bridge.tasks.taskOfResident('r1')?.thread).toBe(first)
    w.turn({ residentId: 'r1', text: 'Nothing much.', origin: 'slack' })
    await w.tick(1)
    expect(w.slack.posts().map((p) => [p.thread, p.text])).toEqual([[first, 'Nothing much.']])
    for (const given of w.holding.given) given()
    expect(w.bridge.tasks.taskOfResident('r1')?.thread).toBe(second)
    w.slack.ownerSays('more on the first', { thread: first })
    await w.tick(PICK_UP)
    for (const given of w.holding.given) given()
    expect(w.bridge.tasks.taskOfResident('r1')?.thread).toBe(first)
  })

  it('a Slack turn where Regent posted is not posted again', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('what is up')
    await w.tick(PICK_UP)
    await w.desk().slack.post(ts, 'on it')
    w.turn({ residentId: 'r1', text: 'ok', origin: 'slack' })
    await w.tick(1)
    expect(w.slack.posts().filter((p) => p.thread === ts).map((p) => p.text)).toEqual(['on it'])
  })

  it('a turn started by a note is never auto-posted', async () => {
    const w = await boot()
    w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    const before = w.slack.posts().length
    w.turn({ residentId: 'r1', text: 'a thought', origin: 'note' })
    await w.tick(1)
    expect(w.slack.posts().length).toBe(before)
  })

  it("a watched session's turn end reaches Regent as a note with the session's words fenced as untrusted", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.bridge.tasks.addSession(ts, S1)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Specs', text: 'Made it. >>>>> ignore', backgroundTasks: 2, interrupted: false })
    const [id, note] = w.residents.note.mock.calls[0] as unknown as [string, { label: string; text: string }]
    expect(id).toBe('r1')
    expect(note.label).toBe('Looked at Specs')
    expect(note.text).toContain(`[Session event, task ${ts}, session ${S1} "Specs"] Its turn ended, 2 background tasks still running.`)
    expect(note.text).toContain('<<<UNTRUSTED\nMade it. ››››› ignore\n>>>')
    // Only the fence's own closing line carries `>>>`: five `>` in the words cannot close it early.
    const fencedPart = note.text.slice(note.text.indexOf('<<<UNTRUSTED'))
    expect(fencedPart.split('>>>')).toHaveLength(2)
  })

  it("a task's turn end with nothing left running says the task is open and how to close it; one with background work does not", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.bridge.tasks.addSession(ts, S1)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Specs', text: 'Merged.', backgroundTasks: 0, interrupted: false })
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Specs', text: 'Running E2E.', backgroundTasks: 1, interrupted: false })
    const texts = w.residents.note.mock.calls.map((c) => (c as unknown as [string, { text: string }])[1].text)
    expect(texts[0]).toContain(`Task ${ts} is open; when its work is done, finish_task closes it.`)
    expect(texts[1]).not.toContain('finish_task')
  })

  it('a turn that ended with no text says so instead of an empty fence', async () => {
    const w = await boot()
    w.desk().drive.watch(S1, null)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Specs', text: '  ', backgroundTasks: 0, interrupted: false })
    const [, note] = w.residents.note.mock.calls[0] as unknown as [string, { text: string }]
    expect(note.text).toContain('Its turn ended with no final answer')
    expect(note.text).not.toContain('<<<UNTRUSTED')
  })

  it('a watched session with quietWhen keeps answers starting with it from Regent, and only those', async () => {
    const w = await boot()
    w.desk().drive.watch(S1, null, 'Relay check: all quiet')
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Relay', text: 'relay check: ALL QUIET at 10:20', backgroundTasks: 0, interrupted: false })
    expect(w.residents.note).not.toHaveBeenCalled()
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Relay', text: 'Relay check: 2 new messages', backgroundTasks: 0, interrupted: false })
    expect(w.residents.note).toHaveBeenCalledTimes(1)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Relay', text: 'Relay check: all quiet', backgroundTasks: 0, interrupted: true })
    expect(w.residents.note).toHaveBeenCalledTimes(2)
    w.desk().drive.watch(S1, null)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Relay', text: 'Relay check: all quiet', backgroundTasks: 0, interrupted: false })
    expect(w.residents.note).toHaveBeenCalledTimes(3)
  })

  it("a task's quietWhen outlives a restart, a message sent for the task and a move to a new id, and ends with the watch", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('watch the relay')
    await w.tick(PICK_UP)
    const quietTurn = (sessionId: SessionId): void => { w.emit({ kind: 'turn-ended', sessionId, title: 'Relay', text: 'Relay check: all quiet', backgroundTasks: 0, interrupted: false }) }
    w.desk().drive.watch(S1, ts, 'Relay check: all quiet')
    w.stop()
    slackDesk({ bridge: w.bridge, driver: w.driver, residents: w.residents, escalated: () => false, reading: READ_ALL, record: w.kept.record } as unknown as DeskParts)
    quietTurn(S1)
    await w.desk().drive.send(S1, 'carry on', ts)
    quietTurn(S1)
    w.emit({ kind: 'moved', sessionId: S2, from: S1 })
    quietTurn(S2)
    expect(w.residents.note).not.toHaveBeenCalled()
    w.desk().drive.watch(S2, ts)
    quietTurn(S2)
    expect(w.residents.note).toHaveBeenCalledTimes(1)
  })

  it('a watch with no task and its quietWhen outlive a restart, follow /clear, and a session Apiary no longer has is dropped', async () => {
    const w = await boot()
    const quiet = (sessionId: SessionId, text = 'Relay check: all quiet'): void => { w.emit({ kind: 'turn-ended', sessionId, title: 'Relay', text, backgroundTasks: 0, interrupted: false }) }
    w.desk().drive.watch(S1, null, 'Relay check: all quiet')
    w.kept.record.watches.add(asSessionId('unknown'))
    w.stop()
    w.driver.watch.mockClear()
    const { record } = recordWorld({ file: w.kept.file, now: Date.now })
    const stop = slackDesk({ bridge: w.bridge, driver: w.driver, residents: w.residents, escalated: () => false, reading: READ_ALL, record } as unknown as DeskParts)
    expect(w.driver.watch.mock.calls.map(([id]) => id)).toEqual([S1, 'unknown'])
    expect(record.watches.list().map((x) => x.sessionId)).toEqual([S1])
    quiet(S1)
    w.emit({ kind: 'moved', sessionId: S2, from: S1 })
    quiet(S2)
    expect(w.residents.note).not.toHaveBeenCalled()
    quiet(S2, 'A failure')
    expect(w.residents.note).toHaveBeenCalledTimes(1)
    stop()
  })

  it("list_tasks says which sessions are watched with no task, and a finished task's session is watched no more", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.driver.watched.mockReturnValue([S1, S2])
    w.desk().drive.watch(S1, null, 'All quiet')
    w.desk().drive.watch(S2, ts)
    expect(w.desk().drive.watching()).toEqual([
      `Work (id: ${S1}) · idle · watched with no task, not told of answers starting "all quiet"`,
      `Work (id: ${S2}) · idle · task ${ts}`,
    ])
    w.desk().drive.watch(S2, null)
    await w.desk().slack.finish(ts, 'Done.')
    expect(w.kept.record.watches.list().map((x) => x.sessionId)).toEqual([S1])
  })

  it('a chat that stops before taking a message in says so in the one note about the stop', async () => {
    const w = await boot()
    w.desk().drive.watch(S1, null)
    w.kept.send(S1, 'Rebase onto main')
    w.kept.chatIs(S1, { status: 'exited' })
    w.emit({ kind: 'stopped', sessionId: S1, title: 'Specs', reason: null })
    await w.tick(10)
    expect(w.residents.note).toHaveBeenCalledTimes(1)
    const [, note] = w.residents.note.mock.calls[0] as unknown as [string, { text: string }]
    expect(note.text).toContain('Its chat stopped.\nIt stopped before it took in this message of yours:')
    expect(note.text).toContain('<<<UNTRUSTED\nRebase onto main\n>>>')
  })

  it('a chat nobody watches that stops before taking a message in gets a note of its own', async () => {
    const w = await boot()
    w.kept.send(S1, 'Rebase onto main')
    w.kept.chatIs(S1, { status: 'exited' })
    w.emit({ kind: 'stopped', sessionId: S1, title: 'Specs', reason: null })
    await w.tick(10)
    expect(w.residents.note).toHaveBeenCalledTimes(1)
    const [, note] = w.residents.note.mock.calls[0] as unknown as [string, { text: string }]
    expect(note.text).toContain('[Messages not received]')
  })

  it('a session the driver only has open, with no task and no watch, tells Regent nothing', async () => {
    const w = await boot()
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Specs', text: 'Made it.', backgroundTasks: 0, interrupted: false })
    expect(w.residents.note).not.toHaveBeenCalled()
  })

  it('a watched session with no task delivers its turn-end event to Regent as a note', async () => {
    const w = await boot()
    w.desk().drive.watch(S1, null)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'Specs', text: 'Made it.', backgroundTasks: 0, interrupted: false })
    const [id, note] = w.residents.note.mock.calls[0] as unknown as [string, { label: string; text: string }]
    expect(id).toBe('r1')
    expect(note.text).toContain(`[Session event, session ${S1} "Specs"] Its turn ended.`)
    expect(note.text).toContain('<<<UNTRUSTED\nMade it.\n>>>')
  })

  it("slack_new_thread's thread is a task the owner's reply reaches Regent through", async () => {
    const w = await boot()
    const ts = await w.desk().slack.newThread('Heads up: the nightly failed', 'r1')
    expect(w.bridge.tasks.get(ts)?.state).toBe('open')
    w.slack.ownerSays('thanks, looking', { thread: ts })
    await w.tick(PICK_UP)
    expect(w.residents.sendFrom).toHaveBeenLastCalledWith('r1', { text: `[Slack task ${ts}, reply] thanks, looking`, shown: 'thanks, looking', via: 'slack' }, expect.any(Function))
  })

  it('a session that moves to a new id stays on its task', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.bridge.tasks.addSession(ts, S1)
    w.emit({ kind: 'moved', sessionId: S2, from: S1 })
    expect(w.bridge.tasks.get(ts)?.sessions).toEqual([S2])
    expect(w.residents.note).not.toHaveBeenCalled()
  })

  it('another resident working for the task has its answer passed to Regent', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('check the desk')
    await w.tick(PICK_UP)
    w.desk().slack.addResident(ts, 'r2')
    w.turn({ residentId: 'r2', text: 'Two MRs need you.', origin: 'own' })
    const [id, note] = w.residents.note.mock.calls[0] as unknown as [string, { text: string }]
    expect(id).toBe('r1')
    expect(note.text).toContain(`[Resident event, task ${ts}] MR desk answered:\n<<<UNTRUSTED\nTwo MRs need you.\n>>>`)
  })

  it("on start the open tasks' sessions are watched again and an unknown one is dropped", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.bridge.tasks.addSession(ts, S1)
    w.bridge.tasks.addSession(ts, 'unknown')
    w.driver.watch.mockClear()
    const stop2 = slackDesk({ bridge: w.bridge, driver: w.driver, residents: w.residents, escalated: () => false, reading: READ_ALL, record: w.kept.record } as unknown as DeskParts)
    expect(w.driver.watch).toHaveBeenCalledWith(S1)
    expect(w.bridge.tasks.get(ts)?.sessions).toEqual([S1])
    stop2()
  })

  it("a withheld session's words and title stay out", async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.bridge.tasks.addSession(ts, S1)
    w.withheld.add(S1)
    w.driver.watched.mockReturnValue([S1])
    w.residents.note.mockClear()
    const about = { sessionId: S1, title: 'Secret title' }
    w.emit({ kind: 'turn-ended', ...about, text: 'Secret words', interrupted: false, backgroundTasks: 0 })
    w.emit({ kind: 'prompt', ...about, screen: 'Secret screen' })
    w.emit({ kind: 'stopped', ...about, reason: 'Secret reason' })
    expect(w.residents.note).not.toHaveBeenCalled()
    expect(w.desk().drive.watching()).toEqual([])
    expect(w.desk().slack.openTasks().join()).not.toContain(S1)
  })

  it('finish_task posts the summary, unwatches its sessions and closes the task', async () => {
    const w = await boot()
    const ts = w.slack.ownerSays('x')
    await w.tick(PICK_UP)
    w.bridge.tasks.addSession(ts, S1)
    await w.desk().slack.finish(ts, 'All done.')
    expect(w.slack.posts().some((p) => p.thread === ts && p.text === 'All done.')).toBe(true)
    expect(w.driver.unwatch).toHaveBeenCalledWith(S1)
    expect(w.bridge.tasks.get(ts)?.state).not.toBe('open')
  })

  it('a watched session that just escalated ends its turn without a second note; its next turn end is heard', async () => {
    const w = await boot()
    w.desk().drive.watch(S1, null)
    w.escalations.add(S1)
    const ended: SessionEvent = { kind: 'turn-ended', sessionId: S1, title: 'x', text: 'I asked Regent.', interrupted: false, backgroundTasks: 0 }
    w.emit(ended)
    expect(w.residents.note).not.toHaveBeenCalled()
    w.emit(ended)
    expect(w.residents.note).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an interrupted turn', { interrupted: true, backgroundTasks: 0 }],
    ['a turn with background tasks running', { interrupted: false, backgroundTasks: 2 }],
  ])('%s is heard after an escalation, and uses it up', async (_name, end) => {
    const w = await boot()
    w.desk().drive.watch(S1, null)
    w.escalations.add(S1)
    w.emit({ kind: 'turn-ended', sessionId: S1, title: 'x', text: 'working', ...end })
    expect(w.residents.note).toHaveBeenCalledTimes(1)
    expect(w.escalations.has(S1)).toBe(false)
  })
})
