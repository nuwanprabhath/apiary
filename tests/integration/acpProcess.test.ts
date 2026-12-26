import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AcpClient } from '../../src/main/providers/acp/acpClient'
import { startAcp } from '../../src/main/providers/acp/acpProcess'
import type { AcpDialect } from '../../src/main/providers/acp/dialect'
import { antigravityDialect } from '../../src/main/providers/antigravity/dialect'
import type { ProcessIsolation, ProcessOwner } from '../../src/main/exec/processIsolation'

/** Answers `initialize` with its arguments and the names of its environment. */
const AGENT = `#!${process.execPath}
process.stdin.setEncoding('utf8')
process.stdin.once('data', (line) => {
  const { id } = JSON.parse(line)
  const result = { args: process.argv.slice(2), env: Object.keys(process.env) }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n', () => process.exit(0))
})
`

function setUp(): { home: string; agent: string } {
  const home = mkdtempSync(join(tmpdir(), 'acp-'))
  const agent = join(home, 'agent')
  writeFileSync(agent, AGENT)
  chmodSync(agent, 0o755)
  // The login shell reads this, as it reads a person's own profile.
  writeFileSync(join(home, '.profile'), 'export ANTHROPIC_FROM_PROFILE=1\nexport CLAUDE_FROM_PROFILE=1\n')
  vi.stubEnv('HOME', home)
  return { home, agent }
}

afterEach(() => { vi.unstubAllEnvs() })

const NOT_FOUND = { message: 'Antigravity was not found', code: 'program-not-found' }
const base = { dialect: antigravityDialect, noPathSearch: true, owner: 's1', shell: '/bin/sh', isolation: null, mode: 'manual' as const }

describe('startAcp', () => {
  it('runs `<binary> acp` with no Claude value in its environment, profile or not', async () => {
    const { home, agent } = setUp()
    vi.stubEnv('ANTHROPIC_API_KEY', 'not-a-key')
    vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '1')
    vi.stubEnv('CLAUDECODE', '1')
    vi.stubEnv('KEPT_VALUE', '1')
    const acp = await startAcp({ ...base, binary: agent, cwd: home })
    const answer = await new AcpClient({ transport: acp.transport }).request('initialize') as { args: string[]; env: string[] }
    expect(answer.args).toEqual(['acp'])
    expect(answer.env).toContain('KEPT_VALUE')
    expect(answer.env.filter((name) => /^(CLAUDE|ANTHROPIC)/.test(name))).toEqual([])
    await acp.stop()
  })

  it('waits for a command that takes time to work out, told the folder and the permission mode', async () => {
    const { home, agent } = setUp()
    const asked: unknown[] = []
    const launch: AcpDialect['launch'] = async (request) => {
      asked.push(request)
      await Promise.resolve()
      return { command: { bin: request.program, flags: ['acp'] }, env: { OWN_VALUE: '1' } }
    }
    const acp = await startAcp({ ...base, dialect: { ...antigravityDialect, launch }, binary: agent, cwd: home, mode: 'plan' })
    const answer = await new AcpClient({ transport: acp.transport }).request('initialize') as { env: string[] }
    expect(asked).toEqual([{ program: agent, cwd: home, mode: 'plan' }])
    expect(answer.env).toContain('OWN_VALUE')
    await acp.stop()
  })

  it('starts in a process scope of its own', async () => {
    const { home, agent } = setUp()
    const owners: ProcessOwner[] = []
    const isolation: ProcessIsolation = {
      launch: (inv, owner) => { owners.push(owner); return { ...inv, unit: null } },
      started: () => {}, ended: () => Promise.resolve(null), onKilled: () => () => {}, live: () => [],
      beforeKill: () => Promise.resolve(() => Promise.resolve()),
    }
    const acp = await startAcp({ ...base, binary: agent, cwd: home, isolation })
    await acp.stop()
    expect(owners).toEqual([{ kind: 'chat', ref: 's1' }])
  })

  it('says so when the program cannot be run, and fails what was asked of it', async () => {
    const { home } = setUp()
    const acp = await startAcp({ ...base, binary: join(home, 'missing'), cwd: home })
    await expect(new AcpClient({ transport: acp.transport }).request('initialize')).rejects.toMatchObject(NOT_FOUND)
  })

  it('does not call a folder that has gone a missing program', async () => {
    const { home, agent } = setUp()
    const acp = await startAcp({ ...base, binary: agent, cwd: join(home, 'deleted') })
    await expect(new AcpClient({ transport: acp.transport }).request('initialize')).rejects.toThrow('agy could not be started')
  })

  it('does not search PATH when told not to', async () => {
    await expect(startAcp({ ...base, binary: null, cwd: tmpdir() })).rejects.toMatchObject(NOT_FOUND)
  })
})
