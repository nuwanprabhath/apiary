import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asAccountId } from '@shared/domain/ids'
import { parseProcessTable } from '../../../src/main/exec/processTable'
import type { AgentTerminalRequest } from '../../../src/main/providers/agent'
import { createAntigravityLaunch, createAntigravityProcesses } from '../../../src/main/providers/antigravity/launch'
import { createAntigravityProbe } from '../../../src/main/providers/antigravity/probe'
import type { ProgramRun } from '../../../src/main/providers/program/programRuns'
import { ShortLivedAgy } from '../../../src/main/providers/antigravity/shortLived'

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const OTHER = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

const request = (intent: AgentTerminalRequest['intent'], over: Partial<AgentTerminalRequest> = {}): AgentTerminalRequest =>
  ({ intent, cwd: '/w', account: null, policy: null, extra: null, ...over })

const launchWith = (over: { binary?: string | null; searchPath?: boolean } = {}) => createAntigravityLaunch({
  binary: () => over.binary ?? null,
  searchPath: over.searchPath ?? true,
})

let dir: string | null = null
afterEach(async () => {
  vi.unstubAllEnvs()
  if (dir !== null) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function script(name: string, body: string): Promise<string> {
  dir ??= await mkdtemp(join(tmpdir(), 'agy-test-'))
  const path = join(dir, name)
  await writeFile(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
  return path
}

describe('the probe', () => {
  it('asks the configured program for its version only', async () => {
    const calls: string[][] = []
    const probe = createAntigravityProbe({ binary: () => '/opt/agy', searchPath: false, run: (program, args) => { calls.push([program, ...args]); return Promise.resolve('1.6.3\n') } })
    expect(await probe()).toEqual({ readiness: 'ready', version: '1.6.3' })
    expect(calls).toEqual([['/opt/agy', '--version']])
  })

  it('asks the login shell for agy when no path is set', async () => {
    // Stands in for the login shell and runs nothing, so no real agy is looked for.
    vi.stubEnv('SHELL', await script('shell', 'printf "%s\\n" "$@" > "$(dirname "$0")/args.txt"\necho 1.6.3'))
    expect(await createAntigravityProbe({ binary: () => null, searchPath: true, run: new ShortLivedAgy().run(10_000) })()).toEqual({ readiness: 'ready', version: '1.6.3' })
    const args = (await readFile(join(dir ?? '', 'args.txt'), 'utf8')).trim().split('\n')
    expect(args.slice(0, 2)).toEqual(['-l', '-c'])
    expect(args.slice(-2)).toEqual(['agy', '--version'])
  })

  it('never asks the login shell when searching is off', async () => {
    const run = vi.fn<ProgramRun>()
    expect(await createAntigravityProbe({ binary: () => null, searchPath: false, run })()).toEqual({ readiness: 'not-found', version: null })
    expect(run).not.toHaveBeenCalled()
  })

  it('holds nothing against a program whose run failed', async () => {
    const probe = createAntigravityProbe({ binary: () => '/opt/agy', searchPath: true, run: () => Promise.reject(new Error('timed out')) })
    expect(await probe()).toEqual({ readiness: 'ready', version: null })
  })

  it('says not found only for a program that is not there or cannot be run', async () => {
    const broken = await script('broken', 'exit 1')
    const slow = await script('slow', 'exec sleep 30')
    const home = dir ?? ''
    vi.stubEnv('SHELL', '/bin/sh')
    vi.stubEnv('HOME', home)
    await writeFile(join(home, 'plain'), 'echo 1.6.3')
    const look = (name: string, timeoutMs = 10_000) =>
      createAntigravityProbe({ binary: () => join(home, name), searchPath: false, run: new ShortLivedAgy().run(timeoutMs) })()
    expect(await look('missing')).toEqual({ readiness: 'not-found', version: null })
    expect(await look('plain')).toEqual({ readiness: 'not-found', version: null })
    expect(await look(basename(broken))).toEqual({ readiness: 'ready', version: null })
    expect(await look(basename(slow), 300)).toEqual({ readiness: 'ready', version: null })
  })

  it.each([
    ['1.5.20', 'too-old'], ['1.6.0', 'too-old'], ['0.9.9', 'too-old'],
    ['1.6.1', 'ready'], ['1.6.10', 'ready'], ['1.10.0', 'ready'], ['2.0.0', 'ready'],
  ])('%s is %s', async (version, readiness) => {
    const probe = createAntigravityProbe({ binary: () => '/opt/agy', searchPath: false, run: () => Promise.resolve(`agy ${version}\n`) })
    expect(await probe()).toEqual({ readiness, version })
  })

  it('does not call a version it cannot read too old', async () => {
    const probe = createAntigravityProbe({ binary: () => '/opt/agy', searchPath: false, run: () => Promise.resolve('nightly\n') })
    expect(await probe()).toEqual({ readiness: 'ready', version: null })
  })

  it('gives agy no Claude or Anthropic value, held by Apiary or exported by the profile', async () => {
    const binary = await script('agy', 'env > "$(dirname "$0")/env.txt"\necho 1.6.3')
    const shell = await script('shell', 'export ANTHROPIC_FROM_PROFILE=p\nshift 2\nexec /bin/sh -c "$@"')
    vi.stubEnv('SHELL', shell)
    vi.stubEnv('ANTHROPIC_API_KEY', 'secret')
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/somewhere')
    vi.stubEnv('AGY_KEPT', 'yes')
    expect(await createAntigravityProbe({ binary: () => binary, searchPath: false, run: new ShortLivedAgy().run(10_000) })()).toEqual({ readiness: 'ready', version: '1.6.3' })
    const env = await readFile(join(dir ?? '', 'env.txt'), 'utf8')
    expect(env).toContain('AGY_KEPT=yes')
    expect(env).not.toMatch(/^(CLAUDE|ANTHROPIC)_/m)
  })
})

describe('the terminal', () => {
  it('starts agy bare for a new session, and on its conversation for an existing one', () => {
    expect(launchWith().terminal(request({ kind: 'new' }))).toEqual({ command: { bin: 'agy', flags: [] }, env: {} })
    expect(launchWith({ binary: '/opt/my agy' }).terminal(request({ kind: 'resume', nativeId: ID })))
      .toEqual({ command: { bin: '/opt/my agy', flags: ['--conversation', ID] }, env: {} })
  })

  it('refuses a fork, a restriction it cannot enforce, and a search that is off', () => {
    expect(() => launchWith().terminal(request({ kind: 'fork', nativeId: ID }))).toThrow(/fork/i)
    expect(() => launchWith().terminal(request({ kind: 'new' }, { policy: { flags: [], env: {} } as never }))).toThrow(/restrict/i)
    expect(() => launchWith({ searchPath: false }).terminal(request({ kind: 'new' }))).toThrow(/not found/)
  })

  it('knows the conversation of a terminal opened on one, and not of a new terminal', () => {
    const at = (openedOn: string | null) => launchWith().sessionOf({ pid: 1, account: asAccountId('main'), openedOn })
    expect(at(ID)?.nativeId).toBe(ID)
    expect(at(null)).toBeNull()
  })
})

describe('its running programs', () => {
  const row = (pid: number, ppid: number, args: string): string => `  ${String(pid)}  ${String(ppid)} 01:00 ${args}`
  const scan = (rows: string[], binary: string | null = null) => createAntigravityProcesses({ binary: () => binary }).scan(parseProcessTable(rows.join('\n')))
  const running = { nativeId: ID, pid: 500, own: false }

  it('are found with the conversation each names', async () => {
    expect(await scan([row(500, 1, `agy --conversation ${ID}`)])).toEqual([running])
    expect(await scan([row(500, 1, `/usr/local/bin/agy --conversation=${ID}`)])).toEqual([running])
    expect(await scan([row(500, 1, `node /x/agy --conversation ${ID}`)])).toEqual([running])
    expect(await scan([row(500, 1, `/opt/my tools/antigravity --conversation ${ID}`)], '/opt/my tools/antigravity')).toEqual([running])
  })

  it('are told apart by their conversation, from other programs, and from those Apiary started', async () => {
    expect(await scan([row(500, 1, `agy --conversation ${OTHER}`)])).toEqual([{ ...running, nativeId: OTHER }])
    expect(await scan([row(501, 1, `bash -c agy --conversation ${ID}`), row(502, 1, `grep agy --conversation ${ID}`)])).toEqual([])
    expect(await scan([row(400, process.pid, 'zsh -l'), row(500, 400, `agy --conversation ${ID}`)])).toEqual([{ ...running, own: true }])
  })

  it('that name no conversation are said to run on one nobody knows', async () => {
    expect(await scan([row(500, 1, 'agy'), row(501, 1, '/opt/ag')], '/opt/ag')).toEqual([{ nativeId: null, pid: 500, own: false }, { nativeId: null, pid: 501, own: false }])
  })
})
