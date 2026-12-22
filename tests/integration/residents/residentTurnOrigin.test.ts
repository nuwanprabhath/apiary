import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { writeTurnOrigin } from '../../../src/main/proactive/turnGuard'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import type { ReportedLimits } from '../../../src/main/chat/rateLimits'
import { ResidentChat } from '../../../src/main/residents/residentChat'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const started: ChildProcess[] = []
const dirs: string[] = []
const chats: ResidentChat[] = []

/** Runs the fake directly instead of through the login shell, which a busy machine stretches. */
function direct(_file: string, args: string[], options: SpawnOptions): ChildProcess {
  const [, , , bin, ...rest] = args
  if (bin === undefined) throw new Error(`not a login-shell exec: ${args.join(' ')}`)
  const child = nodeSpawn(process.execPath, [bin, ...rest], options)
  started.push(child)
  const stdin = child.stdin
  if (stdin !== null) {
    const write = stdin.write.bind(stdin)
    stdin.write = ((chunk: string, ...more: []) => {
      if (chunk.includes('"type":"user"')) events.push('write:user')
      return write(chunk, ...more)
    }) as typeof stdin.write
  }
  return child
}
/** What happened, in order: a turn announced, a user line written to claude. */
const events: string[] = []

afterEach(async () => {
  await Promise.all(chats.splice(0).map((c) => c.stop()))
  started.length = 0
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function build() {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-turn-origin-'))
  dirs.push(dir)
  const space = new ResidentSpace(dir, 'regent')
  const starting = vi.fn<(origin: ResidentTurnOrigin) => void>()
  const ended: ResidentTurnOrigin[] = []
  const limits = vi.fn<(l: ReportedLimits) => void>()
  const refused: boolean[] = []
  const c = new ResidentChat({
    space, name: () => 'Regent', claudeBin: () => FAKE, env: () => ({}), spawn: direct,
    launch: async () => ({ mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'x', permissionMode: 'manual' }),
    titleOf: () => null, onMessage: () => undefined, onActivity: () => undefined,
    onTurnStarting: (origin) => { starting(origin); writeTurnOrigin(dir, origin) },
    onTurnEnded: (origin, _text, _quiet, loginRefused) => { ended.push(origin); refused.push(loginRefused) },
    onLimits: limits,
  })
  chats.push(c)
  const onDisk = (): unknown => (JSON.parse(readFileSync(join(dir, 'turn.json'), 'utf8')) as { origin: unknown }).origin
  return { c, starting, ended, onDisk, dir, limits, refused }
}

describe('a resident turn\'s origin', () => {
  it('is announced before the first message of the turn is written', async () => {
    const { c, starting } = build()
    events.length = 0
    starting.mockImplementation((origin) => { events.push(`starting:${origin}`) })
    await c.send('hello', null, { origin: 'user' })
    // The first is the new claude starting closed; the second opens the user's turn, before its line is written.
    expect(events.filter((e) => e.startsWith('starting') || e === 'write:user')).toEqual(['starting:proactive', 'starting:user', 'write:user'])
  })

  it('says a turn Claude Code refused for its login ended that way, and not one that only talks about a login', async () => {
    const { c, refused } = build()
    await c.send('Not logged in, please run /login')
    await vi.waitFor(() => { expect(refused).toEqual([false]) }, CLAUDE_ANSWERS_MS)
    await c.send('/signed-out')
    await vi.waitFor(() => { expect(refused).toEqual([false, true]) }, CLAUDE_ANSWERS_MS)
    await c.send('/limit')
    await vi.waitFor(() => { expect(refused).toEqual([false, true, false]) }, CLAUDE_ANSWERS_MS)
  })

  it('a fresh claude starts closed, whatever the previous run left in turn.json', async () => {
    const { c, onDisk, dir } = build()
    writeTurnOrigin(dir, 'user')
    await c.start()
    expect(onDisk()).toBe('proactive')
  })

  it('a proactive message joining a user turn closes the guard for the rest of it', async () => {
    const { c, ended, onDisk } = build()
    await c.send('linger', null, { origin: 'user' })
    await vi.waitFor(() => { expect(onDisk()).toBe('user') })
    await c.send('and then this', null, { origin: 'proactive' })
    expect(onDisk()).toBe('proactive')
    await vi.waitFor(() => { expect(ended).toEqual(['proactive']) }, CLAUDE_ANSWERS_MS)
  })

  it('lines claude takes in as one message are each answered: the person\'s next turn is theirs', async () => {
    const { c, ended, onDisk } = build()
    await c.send('merge linger', null, { origin: 'proactive' })
    await Promise.all(['[Check-back 1] a', '[Check-back 2] b', '[Check-back 3] c'].map((t) => c.send(t, null, { origin: 'proactive' })))
    await vi.waitFor(() => { expect(ended).toEqual(['proactive']) }, CLAUDE_ANSWERS_MS)
    await c.send('a question of mine', null, { origin: 'user' })
    expect(onDisk()).toBe('user')
  })

  it('hands on the limits claude reports on a turn, for the Claude usage item', async () => {
    const { c, ended, limits } = build()
    await c.send('hello', null, { origin: 'user' })
    await vi.waitFor(() => { expect(ended).toEqual(['user']) }, CLAUDE_ANSWERS_MS)
    expect(limits).toHaveBeenCalledWith({
      fiveHour: { utilization: 14, resetsAt: '2026-12-17T08:30:00.000Z' }, sevenDay: { utilization: 5, resetsAt: '2026-12-23T16:00:00.000Z' },
    })
  })

  it('announces a turn once, and never one claude opens itself', async () => {
    const { c, starting, ended } = build()
    await c.send('run it held in the background', null, { origin: 'slack' })
    await vi.waitFor(() => { expect(ended).toEqual(['slack']) }, CLAUDE_ANSWERS_MS)
    expect(starting.mock.calls.map((a) => a[0])).toEqual(['proactive', 'slack'])
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toHaveLength(2) }, CLAUDE_ANSWERS_MS)
    expect(starting).toHaveBeenCalledTimes(2)
  })

  it.each(['user', 'slack', 'proactive'] as const)('an own turn after a background task reports the %s turn that started it', async (origin) => {
    const { c, ended } = build()
    await c.send('run it held in the background', null, { origin })
    await vi.waitFor(() => { expect(ended).toEqual([origin]) }, CLAUDE_ANSWERS_MS)
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toEqual([origin, origin]) }, CLAUDE_ANSWERS_MS)
  })

  it('an own turn keeps the last non-own origin, not the first', async () => {
    const { c, ended } = build()
    await c.send('hello', null, { origin: 'user' })
    await vi.waitFor(() => { expect(ended).toEqual(['user']) }, CLAUDE_ANSWERS_MS)
    await c.send('run it held in the background', null, { origin: 'proactive' })
    await vi.waitFor(() => { expect(ended).toEqual(['user', 'proactive']) }, CLAUDE_ANSWERS_MS)
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toEqual(['user', 'proactive', 'proactive']) }, CLAUDE_ANSWERS_MS)
  })
})
