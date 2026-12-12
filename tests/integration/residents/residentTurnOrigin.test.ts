import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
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
    onTurnStarting: starting, onTurnEnded: (origin) => { ended.push(origin) },
  })
  chats.push(c)
  return { c, starting, ended }
}

describe('a resident turn\'s origin', () => {
  it('is announced before the first message of the turn is written', async () => {
    const { c, starting } = build()
    events.length = 0
    starting.mockImplementation((origin) => { events.push(`starting:${origin}`) })
    await c.send('hello', null, { origin: 'proactive' })
    expect(events.filter((e) => e.startsWith('starting') || e === 'write:user')).toEqual(['starting:proactive', 'write:user'])
  })

  it('is called once for a turn a second message joins, and never for a turn claude opens itself', async () => {
    const { c, starting, ended } = build()
    await c.send('run it held in the background', null, { origin: 'slack' })
    await vi.waitFor(() => { expect(ended).toEqual(['slack']) }, 5000)
    expect(starting).toHaveBeenCalledTimes(1)
    started.at(-1)?.kill('SIGUSR2')
    await vi.waitFor(() => { expect(ended).toHaveLength(2) }, 5000)
    expect(starting).toHaveBeenCalledTimes(1)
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
