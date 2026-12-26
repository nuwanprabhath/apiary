import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asAccountId, asPtyId, asSessionId } from '@shared/domain/ids'
import type { ExecFn } from '../../../src/main/exec/run'
import { createAntigravityLaunch } from '../../../src/main/providers/antigravity/launch'
import { createAntigravityProbe } from '../../../src/main/providers/antigravity/probe'
import type { AgyRun } from '../../../src/main/providers/antigravity/runAgy'
import { ShortLivedAgy } from '../../../src/main/providers/antigravity/shortLived'
import type { TerminalRequest } from '../../../src/main/providers/types'

const ID = asSessionId('0f8fad5b-d9cb-469f-a165-70867728950e')
const OTHER = asSessionId('7c9e6679-7425-40de-944b-e07fc1f90ae7')

const request = (intent: TerminalRequest['intent'], over: Partial<TerminalRequest> = {}): TerminalRequest =>
  ({ intent, cwd: '/w', account: null, policy: null, extra: null, ...over })

const launchWith = (over: { binary?: string | null; searchPath?: boolean; exec?: ExecFn } = {}) => createAntigravityLaunch({
  binary: () => over.binary ?? null,
  searchPath: over.searchPath ?? true,
  exec: over.exec ?? (() => Promise.resolve('')),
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
    const run = vi.fn<AgyRun>()
    expect(await createAntigravityProbe({ binary: () => null, searchPath: false, run })()).toEqual({ readiness: 'not-found', version: null })
    expect(run).not.toHaveBeenCalled()
  })

  it('says not found when the program cannot run', async () => {
    const probe = createAntigravityProbe({ binary: () => '/gone/agy', searchPath: true, run: () => Promise.reject(new Error('not found')) })
    expect(await probe()).toEqual({ readiness: 'not-found', version: null })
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
    expect(launchWith({ binary: '/opt/my agy' }).terminal(request({ kind: 'resume', sessionId: ID })))
      .toEqual({ command: { bin: '/opt/my agy', flags: ['--conversation', ID] }, env: {} })
  })

  it('refuses a fork, a restriction it cannot enforce, and a search that is off', () => {
    expect(() => launchWith().terminal(request({ kind: 'fork', sessionId: ID }))).toThrow(/fork/i)
    expect(() => launchWith().terminal(request({ kind: 'new' }, { policy: { flags: [], env: {} } as never }))).toThrow(/restrict/i)
    expect(() => launchWith({ searchPath: false }).terminal(request({ kind: 'new' }))).toThrow(/not found/)
  })

  it('knows the session of a terminal opened on it, and not a new terminal', () => {
    const launch = createAntigravityLaunch({ binary: () => null, searchPath: true, exec: () => Promise.resolve('') })
    const at = (ptyId: string): string | null => launch.sessionOf({ ptyId: asPtyId(ptyId), pid: 1, account: asAccountId('main') })?.sessionId ?? null
    const fresh = 'new:11111111-2222-3333-4444-555555555555'
    expect(at(ID)).toBe(ID)
    expect(at(fresh)).toBeNull()
  })
})

describe('heldElsewhere', () => {
  const held = (ps: string, binary: string | null = null): Promise<boolean> => launchWith({ binary, exec: () => Promise.resolve(ps) }).heldElsewhere(ID)
  const row = (pid: number, ppid: number, args: string): string => `  ${String(pid)}  ${String(ppid)} ${args}`

  it('finds an agy that names the conversation and is not Apiary\'s', async () => {
    expect(await held(row(500, 1, `agy --conversation ${ID}`))).toBe(true)
    expect(await held(row(500, 1, `/usr/local/bin/agy --conversation=${ID}`))).toBe(true)
    expect(await held(row(500, 1, `node /x/agy --conversation ${ID}`))).toBe(true)
    expect(await held(row(500, 1, `/opt/my tools/antigravity --conversation ${ID}`), '/opt/my tools/antigravity')).toBe(true)
  })

  it('ignores another conversation, another program and Apiary\'s own terminal', async () => {
    expect(await held(row(500, 1, `agy --conversation ${OTHER}`))).toBe(false)
    expect(await held(row(500, 1, `bash -c agy --conversation ${ID}`))).toBe(false)
    expect(await held(row(500, 1, `grep agy --conversation ${ID}`))).toBe(false)
    expect(await held([row(400, process.pid, 'zsh -l'), row(500, 400, `agy --conversation ${ID}`)].join('\n'))).toBe(false)
  })

  it('sees none when the processes cannot be listed', async () => {
    expect(await launchWith({ exec: () => Promise.reject(new Error('no ps')) }).heldElsewhere(ID)).toBe(false)
  })
})
