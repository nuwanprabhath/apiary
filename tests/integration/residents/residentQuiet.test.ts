import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ResidentMessage, ResidentTurnOrigin } from '@shared/domain/residents'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { ResidentChat } from '../../../src/main/residents/residentChat'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const dirs: string[] = []
const chats: ResidentChat[] = []

function direct(_file: string, args: string[], options: SpawnOptions): ChildProcess {
  const [, , , bin, ...rest] = args
  if (bin === undefined) throw new Error(`not a login-shell exec: ${args.join(' ')}`)
  return nodeSpawn(process.execPath, [bin, ...rest], options)
}

afterEach(async () => {
  await Promise.all(chats.splice(0).map((c) => c.stop()))
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function build() {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-quiet-'))
  dirs.push(dir)
  const space = new ResidentSpace(dir, 'regent')
  const pushed = new Map<string, ResidentMessage>()
  const ended: { origin: ResidentTurnOrigin; quiet: string | null }[] = []
  const c = new ResidentChat({
    space, name: () => 'Regent', claudeBin: () => FAKE, env: () => ({}), spawn: direct,
    launch: async () => ({ mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'x', permissionMode: 'manual' }),
    titleOf: () => null, onMessage: (m) => { pushed.set(m.id, m) }, onActivity: () => undefined,
    onTurnEnded: (origin, _text, quiet) => { ended.push({ origin, quiet }) },
  })
  chats.push(c)
  return { c, space, pushed, ended }
}

describe('a turn that found nothing to do', () => {
  it('a proactive turn answered "Quiet." hides its note and its answer, and tells Activity', async () => {
    const { c, space, pushed, ended } = build()
    await c.send('[Proactive signals slack] answer-quiet', null, { shown: 'Checked signals (Slack)', note: true, origin: 'proactive' })
    await vi.waitFor(() => { expect(ended).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    expect(ended[0]?.quiet).toBe('Checked signals (Slack)')
    const stored = space.loadHistory().filter((m) => m.text !== '')
    expect(stored.map((m) => [m.text, m.quiet])).toEqual([['Checked signals (Slack)', true], ['Quiet.', true]])
    expect([...pushed.values()].every((m) => m.quiet === true)).toBe(true)
  })

  it('a person\'s own turn answered "Quiet." is not hidden', async () => {
    const { c, space, ended } = build()
    await c.send('answer-quiet', null, { origin: 'user' })
    await vi.waitFor(() => { expect(ended).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    expect(ended[0]?.quiet).toBeNull()
    expect(space.loadHistory().some((m) => m.quiet === true)).toBe(false)
  })

  it('a proactive turn with a real answer is shown', async () => {
    const { c, space, ended } = build()
    await c.send('hello', null, { shown: 'Check-back: x', note: true, origin: 'proactive' })
    await vi.waitFor(() => { expect(ended).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    expect(space.loadHistory().some((m) => m.quiet === true)).toBe(false)
  })
})

describe('refused tool calls', () => {
  it('counts each refused call by tool and wording, says when a kind is new, and shows the latest kind first', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-refused-'))
    dirs.push(dir)
    const space = new ResidentSpace(dir, 'regent')
    const heard: { tool: string; novel: boolean }[] = []
    const ended: ResidentTurnOrigin[] = []
    const c = new ResidentChat({
      space, name: () => 'Regent', claudeBin: () => FAKE, env: () => ({}), spawn: direct,
      launch: async () => ({ mcpConfig: space.writeMcpConfig('http://127.0.0.1:1/mcp', 'token'), model: 'sonnet', systemPrompt: 'x', permissionMode: 'manual' }),
      titleOf: () => null, onMessage: () => undefined, onActivity: () => undefined,
      onTurnEnded: (origin) => { ended.push(origin) },
      onToolError: (e) => { heard.push({ tool: e.tool, novel: e.novel }) },
    })
    chats.push(c)
    await c.send('refused', null, { origin: 'proactive' })
    await vi.waitFor(() => { expect(ended).toHaveLength(1) }, CLAUDE_ANSWERS_MS)
    expect(heard).toEqual([{ tool: 'mcp__apiary__offer', novel: true }, { tool: 'mcp__apiary__offer', novel: false }])
    expect(c.refusals()).toEqual([{ tool: 'mcp__apiary__offer', reason: 'offer says: summary must be # to # characters (try #)', count: 2, lastAt: expect.any(Number) as number }])
  })
})
