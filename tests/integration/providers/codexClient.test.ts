/**
 * The client and the readers against a stand-in for `codex` that runs as a program of its own (`tests/providers/codex`).
 * It is written from Codex's documentation: this proves that both halves read it alike, not that the real one agrees.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foldChatEvent } from '@shared/chatFold'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { CODEX_EFFORTS } from '@shared/providers/codex'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { CodexCards } from '../../../src/main/providers/codex/cards'
import { CodexClient } from '../../../src/main/providers/codex/client'
import { CodexUpdates } from '../../../src/main/providers/codex/events'
import { askLimits, askUsage, limitLiftsAt } from '../../../src/main/providers/codex/limits'
import { probeCodex, signInFromAccount } from '../../../src/main/providers/codex/probe'
import { startAppServer, startCodexRun } from '../../../src/main/providers/codex/process'
import { outputOfRun } from '../../../src/main/providers/program/programRuns'
import type { AgentProcess } from '../../../src/main/providers/program/agentProgram'
import { refusesManual, settingsTaken, type CodexMode } from '../../../src/main/providers/codex/settings'
import {
  isNothingToStop, isThreadGone, isThreadHeldElsewhere, listConversations, listModels, readConversation, resumeThread, openThread, steerParams, threadIdOf, turnParams,
} from '../../../src/main/providers/codex/threads'
import { chatTurnEnd, type CodexTurnEnd } from '../../../src/main/providers/codex/turnEnd'
import type { Received } from '../../conformance/kit'
import { installCodex, type InstalledCodex } from '../../providers/codex/install'
import { asSessionId } from '@shared/domain/ids'

const RUN_LIMIT_MS = 15_000
const NO_SUCH_THREAD = '0199a213-81c0-7800-8aa1-bbab2a035a53'

let dir: string
let fake: InstalledCodex
/** Everything Apiary's own code sends must be something Codex takes; only the last tests send what it does not. */
let mayComplain = false
const running: AgentProcess[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-codex-'))
  fake = installCodex(dir)
})
afterEach(async () => {
  await Promise.all(running.splice(0).map((p) => p.stop()))
  vi.unstubAllEnvs()
  const complaints = mayComplain ? [] : fake.complaints()
  mayComplain = false
  rmSync(dir, { recursive: true, force: true })
  if (complaints.length > 0) throw new Error(`Codex would refuse: ${complaints.join('\n')}`)
})

const heard = <K extends Received['kind']>(kind: K) => fake.received().filter((r): r is Extract<Received, { kind: K }> => r.kind === kind)

/** A client on a server of its own, with what a chat adds to it: one thread, its cards and its state. */
async function connected(mode: CodexMode = 'acceptEdits') {
  const process = startAppServer({ binary: fake.binary, noPathSearch: true, cwd: dir, owner: 'test', isolation: null })
  running.push(process)
  let state: ChatState | null = null
  let updates: CodexUpdates | null = null
  const ends: CodexTurnEnd[] = []
  const notes: string[] = []
  const closed = vi.fn()
  const emit = (event: NormalizedChatEvent): void => { if (state !== null) state = foldChatEvent(state, event) }
  const cards = new CodexCards({ emit, changesOf: (turn, item) => updates?.changesOf(turn, item), denied: () => {}, note: (text) => { notes.push(text) } })
  const client = new CodexClient({
    transport: process.transport, onClose: closed, onRequest: (method, params, id) => cards.ask(method, params, id),
    onNotification: (method, params) => {
      if (method === 'serverRequest/resolved') cards.takenBack(params)
      const said = updates?.hear(method, params)
      said?.events.forEach(emit)
      if (said !== undefined && said.ended !== null) ends.push(said.ended)
    },
  })
  const greeted = await client.initialize('2.1.0')
  const settings = { cwd: dir, mode, model: null }
  const on = (answer: unknown): string => {
    const id = threadIdOf(answer)
    state = emptyChatState(asSessionId(id), 'codex')
    updates = new CodexUpdates({ threadId: id, now: Date.now })
    return id
  }
  return {
    process, client, greeted, cards, ends, notes, closed, settings,
    state: () => state ?? emptyChatState(asSessionId(threadIdOf(null))), turnId: () => updates?.turnId ?? '', flush: () => { updates?.flush().forEach(emit) },
    start: async () => on(await openThread(client, settings)), resume: async (id: string) => on(await resumeThread(client, id, settings)),
    say: (id: string, text: string) => client.request('turn/start', turnParams(id, text, { mode, model: null, effort: null })),
    ended: async (n = 1) => { await expect.poll(() => ends.length).toBe(n); return ends.at(-1) },
    blocks: () => (state?.live ?? []).flatMap((m) => m.blocks),
  }
}

describe('a turn with a server of Apiary\'s own', () => {
  it('thinks, speaks and runs things, in order, and ends', async () => {
    fake.script([[
      { think: 'I should look first.' }, { say: 'Looking' }, { say: ' now.' }, { tool: { does: 'read', subject: 'notes.txt' }, result: 'three birds' },
      { tool: { does: 'edit', subject: '/p/a.ts' }, result: '' }, { tool: { does: 'run', subject: 'make nest' }, result: 'no rule', failed: true }, { say: 'It has no such rule.' },
    ]])
    const chat = await connected()
    expect(chat.greeted.version).toBe('0.180.0')
    const id = await chat.start()
    await chat.say(id, 'Make the nest')
    expect(await chat.ended()).toEqual({ kind: 'finished' })
    expect(chat.blocks().map((b) => (b.type === 'tool_use' ? b.name : b.type === 'tool_result' ? `${b.content} ${String(b.isError)}` : 'text' in b ? b.text : b.type)))
      .toEqual(['I should look first.', 'Looking now.', 'Read', 'three birds false', 'Edit', ' false', 'Bash', 'no rule true', 'It has no such rule.'])
    expect(chat.state()).toMatchObject({ contextUsed: 5200, contextWindow: 272_000, streaming: null })
    expect(heard('start').map((s) => s.argv)).toEqual([['app-server']])
  })

  it('asks leave, and takes yes, always and no as what they are', async () => {
    const run = { does: 'run', subject: 'touch nest.txt' } as const
    const edit = { does: 'edit', subject: '/p/a.ts' } as const
    fake.script([[
      { askPermission: run, offersAlways: true, onAllow: [{ tool: run, result: 'made it' }], onDeny: [] },
      { askPermission: edit, offersAlways: true, onAllow: [{ tool: edit, result: '' }], onDeny: [] },
      { askPermission: run, onAllow: [], onDeny: [{ say: 'I left it alone.' }] },
      { askQuestion: { text: 'Which bird?', choices: ['A wren', 'An owl'] } },
    ]])
    const chat = await connected('manual')
    await chat.say(await chat.start(), 'Build')
    let last = ''
    const card = async () => {
      await expect.poll(() => chat.state().permissions[0]?.requestId ?? last).not.toBe(last)
      last = chat.state().permissions[0]?.requestId ?? ''
      return chat.state().permissions[0]
    }
    expect(await card()).toMatchObject({ toolName: 'Bash', input: { command: 'touch nest.txt' }, canAlwaysAllow: true })
    chat.cards.respond(last, { behavior: 'allow' })
    expect(await card()).toMatchObject({ toolName: 'Edit', input: { file_path: '/p/a.ts' } })
    chat.cards.respond(last, { behavior: 'allow', always: true })
    expect(await card()).toMatchObject({ canAlwaysAllow: false })
    chat.cards.respond(last, { behavior: 'deny' })
    await card()
    chat.cards.respond(last, { behavior: 'allow', answers: { 'Which bird?': 'A kingfisher' } })
    await chat.ended()
    expect(heard('permission').map((r) => r.answer)).toEqual(['allow', 'always', 'deny'])
    expect(heard('answer')).toEqual([{ kind: 'answer', text: 'A kingfisher' }])
    expect(chat.blocks().filter((b) => b.type === 'tool_result').map((b) => b.content)).toEqual(['made it', '', 'Not allowed.'])
    expect(heard('mode')).toEqual([{ kind: 'mode', mode: 'manual' }])
  })

  it('is stopped with a question open, which allows nothing, and the next one is answered', async () => {
    const run = { does: 'run', subject: 'rm -rf nest' } as const
    fake.script([[{ say: 'I will tidy.' }, { askPermission: run, onAllow: [{ tool: run, result: 'gone' }], onDeny: [] }]])
    const chat = await connected()
    const id = await chat.start()
    await chat.say(id, 'Tidy')
    await expect.poll(() => chat.state().permissions.length).toBe(1)
    const turnId = chat.turnId()
    await chat.client.request('turn/interrupt', { threadId: id, turnId })
    expect(await chat.ended()).toEqual({ kind: 'stopped' })
    expect([heard('permission'), heard('stop').length, chat.state().permissions]).toEqual([[], 1, []])
    expect(await chat.client.request('turn/interrupt', { threadId: id, turnId }).catch(isNothingToStop)).toBe(true)
    await chat.say(id, 'Never mind')
    await chat.ended(2)
    expect(JSON.stringify(chat.blocks())).toContain('Heard: Never mind')
  })

  it('takes words while it runs, and refuses them for a turn that is over', async () => {
    fake.script([[{ say: 'One moment.' }, { hold: 'turn' }]])
    const chat = await connected()
    const id = await chat.start()
    await chat.say(id, 'First')
    await expect.poll(() => heard('holding').length).toBe(1)
    const turnId = chat.turnId()
    await expect(chat.client.request('turn/steer', steerParams(id, turnId, 'And second'))).resolves.toEqual({ turnId })
    fake.release('turn')
    await chat.ended()
    expect(heard('prompt').map((p) => p.text)).toEqual(['First', 'And second'])
    await expect(chat.client.request('turn/steer', steerParams(id, turnId, 'Late'))).rejects.toThrow('no active turn to steer')
  })

  it('a usage limit has no time of its own: the windows say when it lifts', async () => {
    const until = (Math.floor(Date.now() / 1000) + 7200) * 1000
    fake.script([[{ limit: { resetsAtMs: until } }], [{ limit: { resetsAtMs: null } }], [{ signedOut: true }], [{ unknownEnd: true }]])
    const chat = await connected()
    const id = await chat.start()
    const endOf = async (n: number) => {
      await chat.say(id, 'More')
      const end = await chat.ended(n)
      return end === undefined ? null : chatTurnEnd(end, limitLiftsAt(await askLimits(chat.client), Date.now()))
    }
    expect(await endOf(1)).toMatchObject({ reason: 'quota', resetsAtMs: until })
    expect(await endOf(2)).toMatchObject({ reason: 'quota', resetsAtMs: null })
    expect(await endOf(3)).toMatchObject({ reason: 'failed', error: expect.stringContaining('signed out') as string, resetsAtMs: null })
    expect(await endOf(4)).toMatchObject({ reason: 'failed', error: expect.stringContaining('cannot read') as string })
  })

  it('goes on past a request nobody knows, which is refused and said', async () => {
    fake.behave({ asksUnknown: true })
    const chat = await connected()
    await chat.say(await chat.start(), 'Hello')
    expect(await chat.ended()).toEqual({ kind: 'finished' })
    expect(chat.notes).toEqual([expect.stringContaining('item/hologram/requestApproval')])
  })

  it('is asked again when the server was too busy', async () => {
    fake.behave({ overloaded: 2 })
    const chat = await connected()
    await chat.say(await chat.start(), 'Hello')
    expect(await chat.ended()).toEqual({ kind: 'finished' })
  })

  it('a crash ends what was asked with a reason, and keeps what was said', async () => {
    fake.script([[{ say: 'Reading.' }, { crash: 3 }]])
    const chat = await connected()
    const id = await chat.start()
    await chat.say(id, 'Go')
    await expect.poll(() => chat.closed.mock.calls).toEqual([[new Error('codex stopped (code 3)')]])
    chat.flush()
    expect(chat.blocks()).toEqual([{ type: 'text', text: 'Reading.' }])
    await expect(chat.client.request('model/list')).rejects.toThrow('codex stopped (code 3)')
  })
})

describe('conversations', () => {
  it('one is there to go on with only once something was said in it', async () => {
    const chat = await connected()
    const id = await chat.start()
    expect(await listConversations(chat.client)).toEqual([])
    await chat.process.stop()
    const other = await connected('auto')
    expect(await other.resume(id).catch(isThreadGone)).toBe(true)
    expect(await other.resume(NO_SUCH_THREAD).catch(isThreadGone)).toBe(true)
    const kept = await other.start()
    await other.say(kept, 'One')
    await other.ended()
    await other.process.stop()
    const again = await connected('auto')
    expect(await again.resume(kept)).toBe(kept)
    expect((await listConversations(again.client)).map((c) => [c.nativeId, c.cwd, c.title])).toEqual([[kept, dir, 'One']])
    expect((await readConversation(again.client, kept)).map((m) => [m.role, m.blocks[0]])).toEqual([['user', { type: 'text', text: 'One' }], ['assistant', { type: 'text', text: 'Heard: One' }]])
  })

  it('one that another program is writing says so', async () => {
    const chat = await connected()
    const id = await chat.start()
    await chat.say(id, 'One')
    await chat.ended()
    await chat.process.stop()
    fake.behave({ heldElsewhere: true })
    expect(await (await connected()).resume(id).catch(isThreadHeldElsewhere)).toBe(true)
  })

  it('starts in the mode it was asked for, and Manual refused is no other mode', async () => {
    const chat = await connected('manual')
    expect(settingsTaken(await openThread(chat.client, chat.settings))).toEqual({ model: 'gpt-6.1-sol', effort: 'medium', mode: 'manual' })
    await chat.process.stop()
    fake.behave({ refusesUntrusted: true })
    expect(await (await connected('manual')).start().catch((e: unknown) => refusesManual('manual', e))).toBe(true)
    expect(heard('open')).toHaveLength(1)
  })
})

describe('what it says of itself', () => {
  const probe = (binary: string | null = fake.binary) =>
    probeCodex(async (args) => {
      const shell = startCodexRun({ binary, noPathSearch: true, cwd: dir }, args)
      try { return await outputOfRun(shell, RUN_LIMIT_MS) } finally { await shell.stop() }
    })

  it('is ready, signed out, too old or not there, with no conversation opened', async () => {
    expect(await probe()).toEqual({ readiness: 'ready', version: '0.180.0' })
    fake.behave({ signIn: 'none' })
    expect(await probe()).toEqual({ readiness: 'signed-out', version: '0.180.0' })
    fake.behave({ version: '0.144.0' })
    expect(await probe()).toEqual({ readiness: 'too-old', version: '0.144.0' })
    for (const binary of [null, '/no/such/codex']) expect(await probe(binary)).toEqual({ readiness: 'not-found', version: null })
    expect(heard('start').map((s) => s.argv.join(' '))).toEqual(['--version', 'login status', '--version', 'login status', '--version'])
  })

  it('lists its models, its limits and who is signed in', async () => {
    const { client } = await connected()
    expect((await listModels(client)).map((m) => [m.value, m.efforts.map((e) => e.id), m.isDefault])).toEqual([
      ['gpt-6.1-sol', CODEX_EFFORTS.map((e) => e.id), true], ['gpt-6.1-luna', ['low', 'medium'], false],
    ])
    expect((await askUsage(client, () => 1)).windows.map((w) => [w.label, w.usedPercent])).toEqual([['5-hour limit', 25], ['Weekly limit', 40]])
    expect(signInFromAccount(await client.request('account/read', { refreshToken: false }))).toBe('signed-in')
  })

  it('an API key has no limits to show', async () => {
    fake.behave({ signIn: 'apiKey' })
    const { client } = await connected()
    expect(signInFromAccount(await client.request('account/read', { refreshToken: false }))).toBe('signed-in')
    await expect(askUsage(client, () => 1)).rejects.toThrow('signed in with ChatGPT')
  })
})

describe('its process', () => {
  it('sees no other agent\'s variables and not that Apiary runs inside a Codex, and keeps the person\'s own', async () => {
    for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED']) vi.stubEnv(name, 'not-for-codex')
    for (const name of ['OPENAI_API_KEY', 'CODEX_HOME', 'CODEX_SQLITE_HOME']) vi.stubEnv(name, 'its-own')
    await connected()
    const env = heard('start')[0]?.env ?? {}
    expect(Object.entries(env).filter(([, value]) => value === 'not-for-codex')).toEqual([])
    expect([env.OPENAI_API_KEY, env.CODEX_HOME, env.CODEX_SQLITE_HOME]).toEqual(['its-own', 'its-own', 'its-own'])
  })

  it('that is not there closes the client with that, and starts nothing without a search', async () => {
    const notFound = expect.objectContaining({ message: 'Codex was not found', code: 'program-not-found' }) as Error
    expect(() => startAppServer({ binary: null, noPathSearch: true, cwd: dir, owner: 'test', isolation: null })).toThrow(notFound)
    const process = startAppServer({ binary: '/no/such/codex', noPathSearch: true, cwd: dir, owner: 'test', isolation: null })
    running.push(process)
    await expect(new CodexClient({ transport: process.transport }).initialize('1')).rejects.toEqual(notFound)
  })

  it('is not said to be missing when it is the folder that is', async () => {
    const process = startAppServer({ binary: fake.binary, noPathSearch: true, cwd: join(dir, 'gone'), owner: 'test', isolation: null })
    running.push(process)
    await expect(new CodexClient({ transport: process.transport }).initialize('1')).rejects.toThrow('codex could not be started')
  })
})

/** The stand-in is only worth something if it refuses: each line here is one Apiary must never send. */
describe('the stand-in refuses and records', () => {
  beforeEach(() => { mayComplain = true })

  it.each([
    ['a start that does not say who reviews', 'thread/start', { cwd: '/p', approvalPolicy: 'on-request', sandbox: 'workspace-write' }, 'without approvalsReviewer'],
    ['no approvals at all', 'thread/start', { cwd: '/p', approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'workspace-write' }, 'with approvalPolicy'],
    ['full access', 'thread/start', { cwd: '/p', approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'danger-full-access' }, 'with sandbox'],
    ['a list of one service only', 'thread/list', { limit: 100 }, 'without modelProviders'],
    ['an experimental field', 'turn/start', { threadId: NO_SUCH_THREAD, input: [{ type: 'text', text: 'x' }], approvalPolicy: 'on-request', approvalsReviewer: 'user', collaborationMode: {} }, 'with collaborationMode'],
    ['an experimental method', 'thread/queue/add', {}, 'requires experimentalApi capability'],
    ['a method that can give the token away', 'getAuthStatus', {}, 'Method not found'],
    ['a turn in a conversation that is not open', 'turn/start', { threadId: NO_SUCH_THREAD, input: [{ type: 'text', text: 'x' }], approvalPolicy: 'on-request', approvalsReviewer: 'user' }, 'thread not loaded'],
  ])('%s', async (_, method, params, why) => {
    const { client } = await connected()
    await expect(client.request(method, params)).rejects.toThrow(why)
    expect(fake.complaints()).toEqual([expect.stringContaining(why)])
  })

  it('a second turn on top of a running one, and an answer to nothing', async () => {
    fake.script([[{ hold: 'turn' }]])
    const chat = await connected()
    const id = await chat.start()
    await chat.say(id, 'First')
    await expect(chat.say(id, 'Second')).rejects.toThrow('steers it')
    chat.process.transport.send(JSON.stringify({ id: 99, result: { decision: 'accept' } }))
    await expect.poll(() => fake.complaints().length).toBe(2)
    expect(fake.complaints()[1]).toContain('an answer to nothing that is open')
    fake.release('turn')
  })
})
