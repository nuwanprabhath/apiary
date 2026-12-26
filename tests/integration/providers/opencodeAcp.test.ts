/**
 * OpenCode's parts against a stand-in that runs as a program of its own (`tests/providers/opencode`), for what the
 * conformance cases do not ask. It is written from OpenCode's documentation: this proves that both halves read it
 * alike, not that the real one agrees.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { spawnLoginShell, type PipedLoginShell } from '../../../src/main/exec/spawnLoginShell'
import type { AcpClient } from '../../../src/main/providers/acp/acpClient'
import { startAcpClient } from '../../../src/main/providers/acp/acpConversations'
import { ProgramRuns } from '../../../src/main/providers/program/programRuns'
import { createOpenCodeAdapter } from '../../../src/main/providers/opencode'
import { OPENCODE_ENV, openCodeLaunch, openCodeTerminal, type OpenCodeStart } from '../../../src/main/providers/opencode/command'
import { openCodeDialect } from '../../../src/main/providers/opencode/dialect'
import { newOpenCodeId } from '../../../src/main/providers/opencode/nativeId'
import { openCodeStarts } from '../../../src/main/providers/opencode/start'
import type { ChatEngine, ChatOptions, ProviderContext, TerminalLaunch } from '../../../src/main/providers/types'
import { must } from '../../fixtures/must'
import { antigravityDeps } from '../../fixtures/scriptedAgy'
import type { Received } from '../../conformance/kit'
import { marksLost } from '../../providers/installFake'
import { installOpenCode, type InstalledOpenCode } from '../../providers/opencode/install'

let home: string
let work: string
let fake: InstalledOpenCode
/** All that Apiary's own code sends must be something OpenCode takes; only the last tests send what it does not. */
let mayComplain = false
const toStop: { stop(): Promise<void> }[] = []

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-opencode-')))
  work = join(home, 'work')
  mkdirSync(work)
  mkdirSync(join(home, 'program'))
  // The same on every machine, and with nobody's configuration to read.
  for (const [name, value] of Object.entries({ HOME: home, SHELL: '/bin/sh', XDG_CONFIG_HOME: undefined, OPENCODE_CONFIG_CONTENT: undefined })) vi.stubEnv(name, value)
  fake = installOpenCode(join(home, 'program'))
})
afterEach(async () => {
  await Promise.all(toStop.splice(0).map((running) => running.stop()))
  vi.unstubAllEnvs()
  const complaints = mayComplain ? [] : fake.complaints()
  mayComplain = false
  rmSync(home, { recursive: true, force: true })
  if (complaints.length > 0) throw new Error(`OpenCode would refuse: ${complaints.join('\n')}`)
})

const heard = <K extends Received['kind']>(kind: K) => fake.received().filter((r): r is Extract<Received, { kind: K }> => r.kind === kind)
const chatStarts = () => heard('start').filter((s) => s.surface === 'chat')

function world() {
  const { deps: { start: _, ...deps }, ...rest } = antigravityDeps()
  const context: ProviderContext = { ...deps, source: deps.source as ProviderContext['source'], binary: () => fake.binary, isOn: () => true }
  return { ...rest, agent: createOpenCodeAdapter(context) }
}

async function newChat(options: ChatOptions = {}, at = world(), forkOf: string | null = null) {
  const moved = vi.fn()
  const start = { cwd: work, account: null, policy: null, extra: null, options, named: asSessionId }
  const engine = await must(at.agent.chat?.create, 'create')({ ...start, forkOf }, { changed: () => {}, moved }, new AbortController().signal)
  toStop.push(engine)
  return { ...at, ...chatOf(engine), id: engine.sessionId, moved }
}

function openChat(nativeId: string, at = world()) {
  const moved = vi.fn()
  const engine = must(at.agent.chat, 'chat').open({
    cwd: work, account: null, policy: null, extra: null, options: {}, named: asSessionId, sessionId: asSessionId(nativeId), nativeId, fresh: false, forkOf: null,
  }, { changed: () => {}, moved })
  toStop.push(engine)
  return { ...at, ...chatOf(engine), moved }
}

function chatOf(engine: ChatEngine) {
  const state = (): ChatState => engine.current
  const settled = async () => { await expect.poll(() => [state().status, state().queued.length], { timeout: 8000 }).toEqual(['idle', 0]) }
  return {
    engine, state, settled,
    blocks: () => state().live.flatMap((m) => m.blocks),
    say: async (text: string) => { engine.send(text); await settled(); return state().ended },
    card: async () => { await expect.poll(() => state().permissions).toHaveLength(1); return must(state().permissions[0], 'a card') },
    texts: () => JSON.stringify(state().live),
  }
}

function run({ command, env }: TerminalLaunch, shell?: string): PipedLoginShell {
  const started = spawnLoginShell({ command, extraEnv: env, envRules: OPENCODE_ENV, cwd: work, detached: true, settleOn: 'close', ...(shell !== undefined && { shell }) })
  started.child.stdin.on('error', () => {})
  toStop.push(started)
  return started
}

async function printed(shell: PipedLoginShell): Promise<{ code: number | null; err: string }> {
  let err = ''
  shell.child.stdout.resume()
  shell.child.stderr.setEncoding('utf8').on('data', (text: string) => { err += text })
  shell.child.stdin.end()
  const { code } = await shell.exited
  return { code, err }
}

const starts = () => openCodeStarts({ runs: new ProgramRuns('opencode', OPENCODE_ENV) })
const startOf = async (): Promise<OpenCodeStart> => ({ program: fake.binary, ...await starts().rulesFor('manual', work) })

interface Update { sessionId: string; update: { sessionUpdate: string; messageId?: string } }

/** Its server with nothing between: for what it does that no part here asks yet. */
async function connected() {
  const sent: Update[] = []
  const { client, process } = await startAcpClient(openCodeDialect(starts()), { binary: () => fake.binary, searchPath: false, isolation: null }, { cwd: work, owner: 'test', mode: 'manual' }, {
    onNotification: (_method, params) => { sent.push(params as Update) },
  })
  toStop.push(process)
  await client.request('initialize', { protocolVersion: 1, clientCapabilities: { session: { compaction: {} } }, clientInfo: { name: 'test', version: '1' } })
  return {
    client, said: (id: string) => sent.filter((u) => u.sessionId === id).map((u) => u.update),
    ask: (method: string, params: Record<string, unknown> = {}) => client.request(method, params) as Promise<Record<string, unknown>>,
    say: (sessionId: string, text: string) => client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, { timeoutMs: null }),
  }
}
const here = (sessionId?: string) => ({ ...(sessionId !== undefined && { sessionId }), cwd: work, mcpServers: [] })
const listed = async (client: AcpClient) => ((await client.request('session/list', { cwd: work })) as { sessions: { sessionId: string }[] }).sessions.map((s) => s.sessionId)

describe('a turn', () => {
  it('thinks, runs a thing and speaks, in order, and says how full the conversation is', async () => {
    fake.script([[{ think: 'Plan' }, { tool: { does: 'read', subject: '/p/a.ts' }, result: 'text' }, { say: 'All ' }, { say: 'good' }]])
    const chat = await newChat()
    expect(await chat.say('Look')).toEqual({ reason: 'done', error: null, resetsAtMs: null })
    expect(chat.blocks()).toMatchObject([
      { type: 'text', text: 'Look' }, { type: 'thinking', text: 'Plan' }, { type: 'tool_use', name: 'Read', input: { file_path: '/p/a.ts' } }, { type: 'tool_result', content: 'text', isError: false }, { type: 'text', text: 'All good' },
    ])
    expect(chat.state()).toMatchObject({ contextUsed: 1540, contextWindow: 200000, model: 'anthropic/claude-sonnet-5-5' })
  })

  it('says what it cannot read, in the turn and at its end', async () => {
    fake.behave({ asksUnknown: true })
    fake.script([[{ unknownOutput: true }, { say: 'Hi' }, { unknownEnd: true }]])
    const chat = await newChat()
    expect(await chat.say('Go')).toMatchObject({ reason: 'failed', error: expect.stringContaining('"evaporated"') as string })
    expect(chat.texts()).toContain('hologram_projected')
  })

  it('keeps a subagent apart, whose session is not listed, and shows a retry until it went on', async () => {
    fake.behave({ subagent: true, retries: true })
    const chat = await newChat()
    await chat.say('Go')
    expect(chat.state().live.map((m) => m.isSidechain)).toEqual([false, true, true, false])
    expect(chat.state().retry).toBeNull()
    expect((await must(chat.agent.conversations, 'conversations').list()).map((c) => c.nativeId)).toEqual([chat.id])
  })

  it('that ends badly says how, and when a limit lifts; a model that is not signed in costs the turn alone', async () => {
    const before = Date.now()
    fake.script([[{ limit: { resetsAtMs: before + 60_000 } }], [{ signedOut: true }]])
    const chat = await newChat()
    const { resetsAtMs, ...end } = await chat.say('Go') ?? {}
    expect(end).toEqual({ reason: 'quota', error: 'Rate limit exceeded' })
    expect(Math.abs((resetsAtMs ?? 0) - before - 60_000)).toBeLessThan(30_000)
    expect((await chat.say('Go'))?.error).toContain('opencode auth login')
    chat.engine.setModel('openrouter/meta/llama-5')
    expect(await chat.say('Go')).toMatchObject({ reason: 'done' })
    expect(chat.reports).not.toContainEqual({ readiness: 'signed-out' })
  })
})

describe('a new chat', () => {
  it('says that its words go to OpenCode when it has no other provider\'s models, and else nothing', async () => {
    expect((await newChat()).blocks()).toEqual([])
    fake.behave({ signIn: 'none' })
    const chat = await newChat()
    expect(chat.texts()).toContain('what you type goes to OpenCode')
    expect(chat.texts()).toContain('opencode auth login')
  })
})

describe('a permission', () => {
  const RUN = { does: 'run', subject: 'npm ci' } as const
  const script = () => { fake.script([[{ askPermission: RUN, offersAlways: true, onAllow: [{ tool: RUN, result: 'ok' }], onDeny: [] }, { say: 'After' }]]) }

  it('has OpenCode\'s own choices, each saying how far it reaches', async () => {
    script()
    const chat = await newChat()
    chat.engine.send('Go')
    const card = await chat.card()
    expect(card.options?.map((o) => o.label)).toEqual(['Allow once', 'Always allow in this project', 'Reject and stop'])
    expect(card.terms).toHaveLength(2)
    chat.engine.respond(card.requestId, { behavior: 'choose', optionId: 'always' })
    await chat.settled()
    expect(heard('permission')).toEqual([{ kind: 'permission', answer: 'always' }])
    expect(chat.blocks()).toMatchObject([{ text: 'Go' }, { name: 'Bash', input: { command: 'npm ci' } }, { content: 'ok' }, { text: 'After' }])
  })

  it('rejected ends the whole turn, and the next one can go another way', async () => {
    script()
    const chat = await newChat()
    chat.engine.send('Go')
    chat.engine.respond((await chat.card()).requestId, { behavior: 'choose', optionId: 'reject' })
    await chat.settled()
    expect(chat.state().ended).toEqual({ reason: 'denied', error: null, resetsAtMs: null })
    expect(await chat.say('Use pnpm')).toMatchObject({ reason: 'done' })
  })
})

describe('a permission mode', () => {
  it('is in the rules of the process: a new one starts a process with its own, and the conversation goes on', async () => {
    const chat = await newChat({ permissionMode: 'acceptEdits' })
    await chat.say('First')
    chat.engine.setPermissionMode('plan')
    await chat.say('Second')
    expect(chatStarts()).toHaveLength(2)
    expect(heard('mode').map((m) => m.mode)).toEqual(['acceptEdits', 'plan'])
    expect(chat.state()).toMatchObject({ permissionMode: 'plan', status: 'idle' })
    expect(JSON.stringify(await chat.written(work, chat.id))).toContain('Heard: Second')
  })

  it('OpenCode does not have is refused, and nothing starts', async () => {
    await expect(newChat({ permissionMode: 'auto' })).rejects.toThrow('OpenCode has no such permission mode')
    expect(heard('start')).toEqual([])
  })
})

describe('a conversation', () => {
  it('forked has its own id and all that was said before; what is said there stays there', async () => {
    fake.script([[{ say: 'First answer' }]])
    const chat = await newChat()
    await chat.say('First')
    const fork = await newChat({}, chat, chat.id)
    expect(fork.id).not.toBe(chat.id)
    expect(JSON.stringify(await fork.written(work, fork.id))).toContain('First answer')
    await fork.say('Only here')
    expect(JSON.stringify(await fork.written(work, fork.id))).toContain('Only here')
    expect(JSON.stringify(await chat.written(work, chat.id))).not.toContain('Only here')
  })

  it('that is gone cannot be forked, in words', async () => {
    marksLost(fake, 'ses_gone')
    await expect(newChat({}, world(), 'ses_gone')).rejects.toThrow('no longer has this conversation')
  })

  it('that a terminal never began opens as a new one, and what the chat was called is told', async () => {
    const id = newOpenCodeId(Date.now())
    marksLost(fake, id)
    const chat = openChat(id)
    await chat.settled()
    expect(chat.moved).toHaveBeenCalledExactlyOnceWith(id, chat.state().sessionId)
    expect(await chat.say('Hello')).toMatchObject({ reason: 'done' })
  })
})

describe('what the real one does with a conversation, and so the stand-in', () => {
  const RUN = { does: 'run', subject: 'npm test' } as const
  const TURN = [{ think: 'Plan' }, { say: 'I run ' }, { say: 'it' }, { tool: RUN, result: 'ok' }, { say: 'Done' }]

  it('says a whole turn again when it is loaded, tools and thoughts too, with the model chosen for it', async () => {
    fake.script([TURN])
    const chat = await newChat({ model: 'opencode/free-one' })
    await chat.say('Test it')
    await chat.engine.stop()
    const again = openChat(chat.id)
    await again.settled()
    expect((await again.written(work, chat.id)).flatMap((m) => m.blocks)).toMatchObject([
      { type: 'text', text: 'Test it' }, { type: 'thinking', text: 'Plan' }, { type: 'text', text: 'I run it' }, { name: 'Bash' }, { content: 'ok' }, { type: 'text', text: 'Done' },
    ])
    expect(again.state().model).toBe('opencode/free-one')
  })

  it('gives the messages of a fork other ids', async () => {
    fake.script([TURN])
    const one = await connected()
    const source = String((await one.ask('session/new', here())).sessionId)
    await one.say(source, 'Test it')
    const fork = String((await one.ask('session/fork', here(source))).sessionId)
    expect(one.said(fork).some((u) => u.sessionUpdate !== 'available_commands_update')).toBe(false)
    const two = await connected()
    for (const id of [source, fork]) await two.ask('session/load', here(id))
    const ids = (id: string) => two.said(id).flatMap((u) => u.messageId ?? [])
    expect(ids(fork)).not.toEqual([])
    expect(ids(fork).filter((id) => ids(source).includes(id))).toEqual([])
  })

  it('shortens it when told to, and says when it could not', async () => {
    const chat = await newChat()
    await chat.say('First')
    await chat.say('/compact')
    expect(chat.blocks().at(-1)).toEqual({ type: 'compact_summary', text: 'What was said so far, in short.' })
    await chat.engine.stop()
    fake.behave({ compactionFails: true })
    const again = openChat(chat.id)
    await again.settled()
    await again.say('/compact')
    expect(again.blocks().at(-1)).toEqual({ type: 'recap', text: 'OpenCode could not shorten the conversation.' })
  })

  it('takes two processes on one session, each adding to it', async () => {
    fake.script([[{ hold: 'first' }, { say: 'One' }], [{ say: 'Two' }]])
    const [one, two] = [await connected(), await connected()]
    const id = String((await one.ask('session/new', here())).sessionId)
    const turn = one.say(id, 'A')
    await expect.poll(() => heard('holding').length).toBe(1)
    await two.ask('session/load', here(id))
    await two.say(id, 'B')
    fake.release('first')
    await turn
    const after = await must(world().agent.conversations, 'conversations').load(id, work)
    expect(after.flatMap((m) => m.blocks).map((b) => 'text' in b && b.text)).toEqual(['A', 'One', 'B', 'Two'])
  })

  it('keeps no session that was closed unused, and deletes one; neither fails for a session it does not know', async () => {
    const { client, ask, say } = await connected()
    const unused = String((await ask('session/new', here())).sessionId)
    expect(await listed(client)).toEqual([unused])
    await ask('session/close', { sessionId: unused })
    expect(await listed(client)).toEqual([])
    const kept = String((await ask('session/new', here())).sessionId)
    await say(kept, 'Keep me')
    await ask('session/close', { sessionId: kept })
    expect(await listed(client)).toEqual([kept])
    for (const method of ['session/delete', 'session/delete', 'session/close']) expect(await ask(method, { sessionId: kept })).toEqual({})
    expect(await listed(client)).toEqual([])
  })
})

describe('starting it', () => {
  it('gives it the rules and none of what is not its own', async () => {
    for (const [name, value] of Object.entries({ CLAUDE_CONFIG_DIR: '/nowhere', OPENCODE_SESSION_ID: 'ses_outer', OPENCODE_PASSWORD: 'x', ANTHROPIC_API_KEY: 'sk-test-not-a-key' })) vi.stubEnv(name, value)
    await newChat()
    const [started] = chatStarts()
    expect(started?.argv).toEqual(['acp'])
    const env = started?.env ?? {}
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}')).toMatchObject({ agents: { build: {}, plan: {} } })
    expect(Object.keys(env).filter((name) => /^(CLAUDE|OPENCODE_|APIARY_OPENCODE|ANTHROPIC)/.test(name)).sort()).toEqual(['ANTHROPIC_API_KEY', 'OPENCODE_CONFIG_CONTENT'])
  })

  it('keeps what the person denied, in their own configuration', async () => {
    mkdirSync(join(home, '.config/opencode'), { recursive: true })
    writeFileSync(join(home, '.config/opencode/opencode.json'), JSON.stringify({ permissions: [{ action: 'shell', resource: 'rm *', effect: 'deny' }] }))
    await newChat()
    expect(chatStarts()[0]?.env.OPENCODE_CONFIG_CONTENT).toContain('{"action":"shell","resource":"rm *","effect":"deny"}')
  })

  it('does not happen when that cannot be read, and says which file; none of it is repeated', async () => {
    writeFileSync(join(work, 'opencode.json'), '{ "key": "sk-secret", oops')
    const refused = await newChat().then(() => '', String)
    expect(refused).toContain(join(work, 'opencode.json'))
    expect(refused).not.toContain('sk-secret')
    expect(heard('start')).toEqual([])
  })

  it('does not happen when a shell profile would put other rules in their place', async () => {
    writeFileSync(join(home, '.bash_profile'), "export OPENCODE_CONFIG_CONTENT='{}'\n")
    const { code, err } = await printed(run(openCodeLaunch(await startOf(), ['acp']), '/bin/bash'))
    expect([code, heard('start')]).toEqual([1, []])
    expect(err).toContain('Your shell profile sets OPENCODE_CONFIG_CONTENT')
  })

  it('does not happen when the rules did not arrive', async () => {
    const { code, err } = await printed(run(openCodeLaunch({ ...await startOf(), config: '' }, ['acp'])))
    expect([code, heard('start')]).toEqual([1, []])
    expect(err).toContain('could not hand OpenCode its rules')
  })
})

describe('a terminal', () => {
  const launch = (options: ChatOptions = {}, intent: { kind: 'new' | 'resume' | 'fork'; nativeId: string } = { kind: 'new', nativeId: 'ses_mine' }) =>
    Promise.resolve().then(() => must(world().agent.launch, 'launch').terminal({ intent, cwd: work, account: null, policy: null, extra: null, options }))
  const terminals = () => heard('start').filter((s) => s.surface === 'terminal')

  it('is on the session it was given, new or not, with the rules of its mode', async () => {
    expect((await printed(run(await launch({ permissionMode: 'plan' })))).code).toBe(0)
    expect(heard('open')).toEqual([{ kind: 'open', conversation: 'ses_mine', fresh: true }])
    expect(JSON.parse(terminals()[0]?.env.OPENCODE_CONFIG_CONTENT ?? '{}')).toMatchObject({ default_agent: 'plan' })
  })

  it.each([['1.18.0', 'is too old'], ['3.0.0', 'does not know OpenCode 3.0.0'], ['unknown', 'could not tell which version']])('of version %s is not started: Apiary\'s rules may be nothing to it', async (version, why) => {
    fake.behave({ version })
    await expect(launch()).rejects.toThrow(why)
    expect(terminals()).toEqual([])
  })

  it('is refused in words when there is no program, or for a fork', async () => {
    await expect(launch({}, { kind: 'fork', nativeId: 'ses_mine' })).rejects.toThrow('cannot fork')
    rmSync(fake.binary)
    await expect(launch()).rejects.toThrow('was not found')
  })

  it('makes that session with the first thing typed, and a chat then has it', async () => {
    const id = newOpenCodeId(Date.now())
    const { child } = run(openCodeTerminal(await startOf(), id))
    const screen: string[] = []
    child.stdout.setEncoding('utf8').on('data', (text: string) => { screen.push(text) })
    await expect.poll(() => screen.join('')).toContain('ctrl+p commands')
    child.stdin.write('Hello\r')
    await expect.poll(() => screen.join('')).toMatch(/esc interrupt[^]*;3H$/)
    const chat = openChat(id)
    await chat.settled()
    expect(JSON.stringify(await chat.written(work, asSessionId(id)))).toContain('Heard: Hello')
    expect(chat.moved).not.toHaveBeenCalled()
  })
})

describe('its limits', () => {
  it('are its Console\'s, and none without a sign-in there, which is not zero', async () => {
    const usage = must(world().agent.usage, 'usage')
    expect((await usage()).windows).toMatchObject([{ usedPercent: 12 }, {}, {}])
    fake.behave({ signIn: 'none' })
    expect((await usage()).windows).toEqual([])
  })
})

describe('the stand-in itself', () => {
  it('complains of what OpenCode would refuse, and of a mode that would not ask', async () => {
    mayComplain = true
    fake.script([[{ askPermission: { does: 'edit', subject: '/p/a.ts' }, onAllow: [], onDeny: [] }]])
    const { ask } = await connected()
    const refused = (method: string, params: Record<string, unknown>) => ask(method, params).then(() => null, (e: unknown) => (e as Error).message)
    const sessionId = String((await ask('session/new', here())).sessionId)
    expect(await refused('session/new', { cwd: 'here', mcpServers: [] })).toContain('absolute')
    expect(await refused('session/set_config_option', { sessionId, configId: 'model', value: 'a/b' })).toBe('model not found: a/b')
    expect(await refused('session/load', { ...here(sessionId), cwd: '/elsewhere' })).toContain('does not belong to cwd')
    expect(await refused('session/hologram', {})).toBe('no such method')
    const chat = await newChat({ permissionMode: 'acceptEdits' })
    chat.engine.send('Go')
    await chat.card()
    expect(fake.complaints().join('\n')).toContain('would not have asked')
    chat.engine.interrupt()
    await chat.settled()
  })

  it('complains when nothing would ask', async () => {
    mayComplain = true
    await printed(run(openCodeLaunch({ ...await startOf(), config: '{}' }, ['acp'])))
    expect(fake.complaints().join('\n')).toContain('nothing would ask')
  })
})
