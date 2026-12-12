import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { writeTurnOrigin } from '../../../src/main/proactive/turnGuard'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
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
  const c = new ResidentChat({
    space, name: () => 'Regent', claudeBin: () => FAKE, env: () => ({}), spawn: direct,
    launch: async () => ({ mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'x', permissionMode: 'manual' }),
    titleOf: () => null, onMessage: () => undefined, onActivity: () => undefined,
    onTurnStarting: (origin) => { starting(origin); writeTurnOrigin(dir, origin) },
    onTurnEnded: (origin) => { ended.push(origin) },
  })
  chats.push(c)
  const onDisk = (): unknown => (JSON.parse(readFileSync(join(dir, 'turn.json'), 'utf8')) as { origin: unknown }).origin
  return { c, starting, ended, onDisk, dir }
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
    await vi.waitFor(() => { expect(ended).toEqual(['proactive']) }, 5000)
  })

  it('announces a turn once, and never one claude opens itself', async () => {
    const { c, starting, ended } = build()
    await c.send('run it held in the background', null, { origin: 'slack' })
    await vi.waitFor(() => { expect(ended).toEqual(['slack']) }, 5000)
    expect(starting.mock.calls.map((a) => a[0])).toEqual(['proactive', 'slack'])
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toHaveLength(2) }, 5000)
    expect(starting).toHaveBeenCalledTimes(2)
  })

  it.each(['user', 'slack', 'proactive'] as const)('an own turn after a background task reports the %s turn that started it', async (origin) => {
    const { c, ended } = build()
    await c.send('run it held in the background', null, { origin })
    await vi.waitFor(() => { expect(ended).toEqual([origin]) }, 5000)
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toEqual([origin, origin]) }, 5000)
  })

  it('an own turn keeps the last non-own origin, not the first', async () => {
    const { c, ended } = build()
    await c.send('hello', null, { origin: 'user' })
    await vi.waitFor(() => { expect(ended).toEqual(['user']) }, 5000)
    await c.send('run it held in the background', null, { origin: 'proactive' })
    await vi.waitFor(() => { expect(ended).toEqual(['user', 'proactive']) }, 5000)
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toEqual(['user', 'proactive', 'proactive']) }, 5000)
  })
})
