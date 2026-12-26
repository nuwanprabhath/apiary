import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createExec } from '../../src/main/exec/run'
import { AcpClient } from '../../src/main/providers/acp/acpClient'
import { readMessage } from '../../src/main/providers/acp/acpGuards'
import { startAcp, type AcpProcess } from '../../src/main/providers/acp/acpProcess'
import { cleanProviderPrefs } from '@shared/settings/providers'
import { FAKE_PROVIDER_SETTINGS } from '../fixtures/fakeProviders'

interface Entry { dir: '<' | '>'; msg: Record<string, unknown>; exit?: number }

const exec = createExec()
const binaryOf = (id: 'antigravity' | 'codex'): string => FAKE_PROVIDER_SETTINGS[id].binary
const recordings = fileURLToPath(new URL('../fixtures/agy/', import.meta.url))
const samples = readdirSync(recordings).flatMap((file) => /^acp-(.*)\.jsonl$/.exec(file)?.[1] ?? [])
const entriesOf = (sample: string): Entry[] => readFileSync(`${recordings}acp-${sample}.jsonl`, 'utf8')
  .split('\n').filter(Boolean).map((line) => JSON.parse(line) as Entry)

function start(sample: string): AcpProcess {
  process.env.FAKE_AGY_SAMPLE = sample
  try {
    return startAcp({ binary: binaryOf('antigravity'), noPathSearch: true, cwd: tmpdir(), owner: 's1', isolation: null, shell: '/bin/sh' })
  } finally {
    delete process.env.FAKE_AGY_SAMPLE
  }
}

describe('the fake provider programs the harnesses point at', () => {
  it('are settings Apiary keeps, with both providers still off', () => {
    const kept = cleanProviderPrefs(FAKE_PROVIDER_SETTINGS, (path) => path.startsWith('/'))
    for (const id of ['antigravity', 'codex'] as const) expect(kept[id]).toEqual({ enabled: false, binary: binaryOf(id), defaultModel: null })
  })

  it.each(['antigravity', 'codex'] as const)('%s runs by its own path and says its version', async (id) => {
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

describe('fake-agy acp', () => {
  it.each(samples)('replays every recorded sample as valid ACP: %s', async (sample) => {
    const entries = entriesOf(sample).filter((entry) => entry.exit === undefined)
    const acp = start(sample)
    const heard: string[] = []
    acp.transport.onLine((line) => { heard.push(line) })
    const arrived = (count: number): Promise<void> => expect.poll(() => heard.length, { timeout: 10_000 }).toBe(count)
    let expected = 0
    for (const [i, { dir, msg }] of entries.entries()) {
      if (dir === '>') acp.transport.send(JSON.stringify(msg))
      else expected++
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
  })

  it('gives each new session its own id, and takes a setting it was not recorded with', async () => {
    const seen: string[] = []
    const acp = start('by-hand-unknown-update')
    const client = new AcpClient({ transport: acp.transport, onNotification: (_method, params) => { seen.push(JSON.stringify(params)) } })
    await client.request('initialize')
    const { sessionId } = await client.request('session/new', { cwd: '/lab/ws' }) as { sessionId: string }
    expect(entriesOf('by-hand-unknown-update').some(({ msg }) => JSON.stringify(msg).includes(sessionId))).toBe(false)
    await expect(client.request('session/set_mode', { sessionId })).resolves.toEqual({})
    await expect(client.request('session/unheard_of', { sessionId })).rejects.toThrow('Method not found')
    await expect(client.request('session/prompt', { sessionId })).resolves.toEqual({ stopReason: 'end_turn' })
    expect(seen).toHaveLength(2)
    expect(seen.every((params) => params.includes(sessionId))).toBe(true)
    await acp.stop()
  })

  it('stops in the middle of a turn, and says a sign-in is needed', async () => {
    const crash = new AcpClient({ transport: start('by-hand-crash').transport })
    await crash.request('initialize')
    await crash.request('session/new')
    await expect(crash.request('session/prompt')).rejects.toThrow('agy stopped (code 1)')
    const acp = start('by-hand-sign-in-needed')
    const signedOut = new AcpClient({ transport: acp.transport })
    await signedOut.request('initialize')
    await expect(signedOut.request('session/new')).rejects.toMatchObject({ code: -32000 })
    await acp.stop()
  })
})
