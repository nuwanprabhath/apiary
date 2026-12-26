import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createExec } from '../../src/main/exec/run'
import { AcpClient } from '../../src/main/providers/acp/acpClient'
import { readMessage } from '../../src/main/providers/acp/acpGuards'
import { startAcp } from '../../src/main/providers/acp/acpProcess'
import type { AgentProcess } from '../../src/main/providers/program/agentProgram'
import { antigravityDialect } from '../../src/main/providers/antigravity/dialect'
import { cleanProviderPrefs } from '@shared/settings/providers'
import { FAKE_PROVIDER_SETTINGS } from '../fixtures/fakeProviders'

interface Entry { dir: '<' | '>'; msg: Record<string, unknown>; exit?: number }

const exec = createExec()
const OTHERS = ['antigravity', 'codex', 'opencode'] as const
const binaryOf = (id: (typeof OTHERS)[number]): string => FAKE_PROVIDER_SETTINGS[id].binary
const recordings = fileURLToPath(new URL('../fixtures/agy/', import.meta.url))
const samples = readdirSync(recordings).flatMap((file) => /^acp-(.*)\.jsonl$/.exec(file)?.[1] ?? [])
const entriesOf = (sample: string): Entry[] => readFileSync(`${recordings}acp-${sample}.jsonl`, 'utf8')
  .split('\n').filter(Boolean).map((line) => JSON.parse(line) as Entry)

async function start(sample: string): Promise<AgentProcess> {
  process.env.FAKE_AGY_SAMPLE = sample
  try {
    return await startAcp({ dialect: antigravityDialect, binary: binaryOf('antigravity'), noPathSearch: true, cwd: tmpdir(), owner: 's1', isolation: null, mode: 'manual', shell: '/bin/sh' })
  } finally {
    delete process.env.FAKE_AGY_SAMPLE
  }
}

/** Where this test's fakes keep their sessions and record what they refuse. */
let state: string
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), 'fake-agy-state-'))
  vi.stubEnv('FAKE_AGY_STATE', state)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(state, { recursive: true, force: true })
})

/** The methods (or, for an answer, the reasons) the fakes refused, oldest first. */
const refused = (): string[] => {
  const file = join(state, 'complaints')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as { why: string; sent: { method?: string } })
    .map(({ why, sent }) => sent.method ?? why)
}

describe('the fake provider programs the harnesses point at', () => {
  it('are settings Apiary keeps, with every one of them still off', () => {
    const kept = cleanProviderPrefs(FAKE_PROVIDER_SETTINGS, (path) => path.startsWith('/'))
    for (const id of OTHERS) expect(kept[id]).toEqual({ enabled: false, binary: binaryOf(id), defaultModel: null })
  })

  it.each(OTHERS)('%s runs by its own path and says its version', async (id) => {
    await expect(exec(binaryOf(id), ['--version'], process.cwd())).resolves.toMatch(/^\d+\.\d+\.\d+\n$/)
  })

  it('reports the recorded usage', async () => {
    const usage = JSON.parse(await exec(binaryOf('antigravity'), ['usage', '--json'], process.cwd())) as { status: string }
    expect(usage.status).toBe('SUCCESS')
  })

  it('fails rather than make up what was not recorded', async () => {
    await expect(exec(binaryOf('antigravity'), ['mcp'], process.cwd())).rejects.toThrow('nothing recorded')
  })
})

const PERMISSION_SAMPLE = 'permission-allow-deny-command'
const NEW = { cwd: '/lab/ws', mcpServers: [] }
const text = (words: string): { type: 'text'; text: string }[] => [{ type: 'text', text: words }]
/** What the real agy refused while being recorded, which the fake has to refuse in turn. */
const REFUSED_WHEN_RECORDED: Partial<Record<string, string[]>> = {
  'handshake-and-errors': ['auth/status', 'session/load', 'session/resume', 'session/prompt', 'nonsense/method'],
}

interface Chat {
  client: AcpClient
  stop: () => Promise<void>
  sessionId: string
  updates: () => Record<string, unknown>[]
}

/** A greeted process with one new session; agy's questions get `answer`. */
async function chat(answer: unknown = { outcome: { outcome: 'cancelled' } }): Promise<Chat> {
  const acp = await start(PERMISSION_SAMPLE)
  const heard: Record<string, unknown>[] = []
  const client = new AcpClient({
    transport: acp.transport,
    onNotification: (_method, params) => { heard.push((params as { update: Record<string, unknown> }).update) },
    onRequest: () => Promise.resolve(answer),
  })
  await client.request('initialize', { protocolVersion: 1 })
  const { sessionId } = await client.request('session/new', NEW) as { sessionId: string }
  return { client, stop: () => acp.stop(), sessionId, updates: () => heard }
}

const statuses = (updates: Record<string, unknown>[]): unknown[] =>
  updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => u.status)

const say = (at: Chat, words: string): Promise<unknown> => at.client.request('session/prompt', { sessionId: at.sessionId, prompt: text(words) })

describe('fake-agy acp', () => {
  it.each(samples)('replays every recorded sample as valid ACP, refusing what was refused: %s', async (sample) => {
    const entries = entriesOf(sample).filter((entry) => entry.exit === undefined)
    const acp = await start(sample)
    const heard: string[] = []
    acp.transport.onLine((line) => { heard.push(line) })
    const arrived = (count: number): Promise<void> => expect.poll(() => heard.length, { timeout: 10_000 }).toBe(count)
    let expected = 0
    // A new session gets an id of its own, which the messages after it then name, as Apiary's would.
    const recorded = new Map(entries.filter(({ dir }) => dir === '<').map(({ msg }) => [msg.id, (msg.result as { sessionId?: string } | undefined)?.sessionId]))
    let made: unknown = null
    const asSent = (msg: Entry['msg']): string => {
      const was = recorded.get(made)
      const answer = heard.map((l) => JSON.parse(l) as Entry['msg']).find((m) => m.method === undefined && m.id === made)
      const now = (answer?.result as { sessionId?: string } | undefined)?.sessionId
      return was === undefined || now === undefined ? JSON.stringify(msg) : JSON.stringify(msg).replaceAll(was, now)
    }
    for (const [i, { dir, msg }] of entries.entries()) {
      if (dir === '>') {
        acp.transport.send(asSent(msg))
        if (msg.method === 'session/new') made = msg.id
      } else expected++
      if (dir === '<' && entries[i + 1]?.dir !== '<') await arrived(expected)
    }
    const shape = (line: string): unknown => {
      const read = readMessage(line)
      return { kind: read.kind, method: 'method' in read ? read.method : null, id: 'id' in read ? read.id : null }
    }
    const said = entries.filter(({ dir }) => dir === '<').map(({ msg }) => shape(JSON.stringify(msg)))
    expect(heard.map(shape)).toEqual(said)
    expect(heard.map((line) => readMessage(line).kind)).not.toContain('bad')
    await acp.stop()
    expect(refused()).toEqual(REFUSED_WHEN_RECORDED[sample] ?? [])
  })

  it.each<[string, number, string, Record<string, unknown>]>([
    ['a new session without a folder', -32602, 'session/new', { mcpServers: [] }],
    ['a relative folder', -32602, 'session/new', { cwd: 'ws', mcpServers: [] }],
    ['a session it does not have', -32002, 'session/load', { ...NEW, sessionId: 'nobody' }],
    ['a mode of another session', -32002, 'session/set_mode', { sessionId: 'nobody', modeId: 'auto' }],
    ['a mode it never offered', -32602, 'session/set_mode', { modeId: 'no-such-mode' }],
    ['a model it never offered', -32602, 'session/set_config_option', { configId: 'model', value: 'no-such-model' }],
    ['a setting it does not have', -32602, 'session/set_config_option', { configId: 'colour', value: 'red' }],
    ['a prompt that is not a list', -32602, 'session/prompt', { prompt: 'hi' }],
    ['a text block without text', -32602, 'session/prompt', { prompt: [{ type: 'text' }] }],
    ['a method it does not know', -32601, 'session/unheard_of', {}],
  ])('refuses %s, and records it', async (_what, code, method, params) => {
    const at = await chat()
    const sent = method.startsWith('session/set_') || method === 'session/prompt' ? { sessionId: at.sessionId, ...params } : params
    await expect(at.client.request(method, sent)).rejects.toMatchObject({ code })
    expect(refused()).toEqual([method])
    await at.stop()
  })

  it('refuses a call before the greeting, and a cancel of a session it does not have', async () => {
    const acp = await start(PERMISSION_SAMPLE)
    const client = new AcpClient({ transport: acp.transport })
    await expect(client.request('session/new', NEW)).rejects.toMatchObject({ code: -32602 })
    await client.request('initialize', { protocolVersion: 1 })
    client.notify('session/cancel', { sessionId: 'nobody' })
    await client.request('session/new', NEW)
    expect(refused()).toEqual(['session/new', 'session/cancel'])
    await acp.stop()
  })

  it('gives each new session its own id, which a later process still has', async () => {
    const first = await chat()
    const second = await chat()
    expect(second.sessionId).not.toBe(first.sessionId)
    await expect(second.client.request('session/load', { ...NEW, sessionId: first.sessionId })).resolves.toEqual({})
    await expect(second.client.request('session/set_mode', { sessionId: first.sessionId, modeId: 'auto' })).resolves.toEqual({})
    expect(refused()).toEqual([])
    await Promise.all([first.stop(), second.stop()])
  })

  it.each([
    ['allow', ['in_progress', 'completed']],
    ['deny', ['in_progress', 'failed']],
  ])('runs the tool only when the answer is %s, whatever the recording did', async (optionId, ran) => {
    const at = await chat({ outcome: { outcome: 'selected', optionId } })
    await say(at, '/usage')
    // Recorded as allowed, then recorded as denied: one of the two goes against the recording.
    for (const words of ['Create file hello.txt containing hi', 'Run the shell command: touch denied.txt']) {
      const before = statuses(at.updates()).length
      await expect(say(at, words)).resolves.toMatchObject({ stopReason: 'end_turn' })
      expect(statuses(at.updates()).slice(before).filter((s) => s !== 'pending')).toEqual(ran)
    }
    expect(refused()).toEqual([])
    await at.stop()
  })

  it('refuses an answer that names no option it offered, and does not run the tool', async () => {
    const at = await chat({ outcome: { outcome: 'selected', optionId: 'yes-always' } })
    await say(at, '/usage')
    await say(at, 'Create file hello.txt containing hi')
    expect(statuses(at.updates())).toContain('failed')
    expect(statuses(at.updates())).not.toContain('completed')
    expect(refused()).toEqual(['not an option that was offered'])
    await at.stop()
  })

  it('refuses a terminal resumed without saying which conversation', async () => {
    await expect(exec(binaryOf('antigravity'), ['--conversation'], process.cwd())).rejects.toThrow('needs an id')
    expect(refused()).toHaveLength(1)
  })

  it('stops in the middle of a turn, and says a sign-in is needed', async () => {
    const crash = new AcpClient({ transport: (await start('by-hand-crash')).transport })
    await crash.request('initialize', { protocolVersion: 1 })
    const { sessionId } = await crash.request('session/new', NEW) as { sessionId: string }
    await expect(crash.request('session/prompt', { sessionId, prompt: text('/usage') })).rejects.toThrow('agy stopped (code 1)')
    const acp = await start('by-hand-sign-in-needed')
    const signedOut = new AcpClient({ transport: acp.transport })
    await signedOut.request('initialize', { protocolVersion: 1 })
    await expect(signedOut.request('session/new', NEW)).rejects.toMatchObject({ code: -32000 })
    expect(refused()).toEqual([])
    await acp.stop()
  })
})
