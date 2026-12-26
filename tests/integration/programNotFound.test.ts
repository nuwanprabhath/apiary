import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import { ChatManager } from '../../src/main/chat/chatManager'
import { spawnLoginShell } from '../../src/main/exec/spawnLoginShell'
import { AcpClient } from '../../src/main/providers/acp/acpClient'
import { startAcp } from '../../src/main/providers/acp/acpProcess'
import { antigravityDialect } from '../../src/main/providers/antigravity/dialect'
import { createAntigravityProbe } from '../../src/main/providers/antigravity/probe'
import { ShortLivedAgy } from '../../src/main/providers/antigravity/shortLived'
import { ProgramRuns } from '../../src/main/providers/program/programRuns'
import { createClaudeProbe } from '../../src/main/providers/claude/claudeProbe'
import { probeCodex } from '../../src/main/providers/codex/probe'
import { CodexRuns, greetCodex, startCodexServer } from '../../src/main/providers/codex/server'
import { OPENCODE_ENV } from '../../src/main/providers/opencode/command'
import { openCodeDialect } from '../../src/main/providers/opencode/dialect'
import { openCodeProbe } from '../../src/main/providers/opencode/probe'
import { openCodeStarts } from '../../src/main/providers/opencode/start'
import { claudeChatOf } from '../fixtures/claudeChatOf'
import { stubAccounts } from '../fixtures/launchAccounts'

/** "Not found" is what the person's login shell says of a program, not what a program that is there answers. */

/** What a version manager puts on `PATH`: it looks for its version file from the working folder up, as asdf and nodenv do. */
const standIn = (versionFile: string, code: number, version: string): string => `#!/bin/sh
d="$PWD"
while [ "$d" != / ]; do [ -f "$d/${versionFile}" ] && { echo '${version}'; exit 0; }; d=$(dirname "$d"); done
echo "no version is set" >&2
exit ${String(code)}
`
const MANAGERS = [['asdf', '.tool-versions', 126], ['nodenv', '.node-version', 127]] as const
const find = (name: string): string | undefined =>
  ['/bin', ...(process.env.PATH ?? '').split(delimiter)].map((dir) => join(dir, name)).find((path) => existsSync(path))

/** A home whose shell profile puts its own `my bin` on `PATH`, and no folder where the real programs are. */
function home(shell = '/bin/sh') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-found-')))
  const project = join(dir, 'project')
  mkdirSync(join(dir, 'my bin'))
  mkdirSync(project)
  for (const name of ['.profile', '.zprofile']) writeFileSync(join(dir, name), 'echo "welcome back"\nexport PATH="$HOME/my bin:/usr/bin:/bin"\n')
  mkdirSync(join(dir, '.config', 'fish'), { recursive: true })
  writeFileSync(join(dir, '.config', 'fish', 'config.fish'), 'set -gx PATH "$HOME/my bin" /usr/bin /bin\n')
  vi.stubEnv('HOME', dir)
  vi.stubEnv('SHELL', shell)
  vi.stubEnv('ZDOTDIR', undefined)
  vi.stubEnv('XDG_CONFIG_HOME', undefined)
  const put = (name: string, body: string): string => {
    const file = join(dir, 'my bin', name)
    writeFileSync(file, body)
    chmodSync(file, 0o755)
    return file
  }
  return { dir, project, put }
}

const lookForClaude = (bin?: string) => createClaudeProbe({ claudeBin: () => bin, searchPath: true, env: () => ({}) }).probe()
const lookForAgy = (binary: string | null = null) =>
  createAntigravityProbe({ binary: () => binary, searchPath: true, run: new ShortLivedAgy().run(8_000) })()
const openCodeRuns = () => new ProgramRuns('opencode', OPENCODE_ENV)
const lookForOpenCode = (binary: string | null = null) => openCodeProbe({ binary: () => binary, searchPath: true, runs: openCodeRuns() })()
const codexAt = (binary: string | null) => ({ binary: () => binary, searchPath: true, isolation: null })
const lookForCodex = (binary: string | null = null) => {
  const runs = new CodexRuns(codexAt(binary))
  return probeCodex((args) => runs.output(args, 8_000))
}

const NOT_FOUND = { readiness: 'not-found', version: null }
/** There, with nothing learnt about it: a real start says what is wrong. */
const THERE = { readiness: 'ready', version: null }

afterEach(() => { vi.unstubAllEnvs() })

describe.each(['bash', 'zsh', 'fish'])('looking for a program through %s', (name) => {
  const shell = find(name)

  it.skipIf(shell === undefined).each(MANAGERS)('finds one of %s with a version in the project only, which a start there runs', async (_name, file, code) => {
    const { project, put } = home(shell)
    put('claude', standIn(file, code, '2.1.360 (Claude Code)'))
    put('agy', standIn(file, code, '1.6.3'))
    put('codex', standIn(file, code, 'codex-cli 0.180.0'))
    put('opencode', standIn(file, code, '2.6.7'))
    writeFileSync(join(project, file), 'nodejs 24.0.0\n')
    const started = await spawnLoginShell({ command: { bin: 'claude', flags: ['--version'] }, cwd: project, envRules: null, stdin: 'ignore' }).exited
    expect(started.code).toBe(0)
    expect([await lookForClaude(), await lookForAgy(), await lookForCodex(), await lookForOpenCode()]).toEqual([THERE, THERE, THERE, THERE])
  })

  it.skipIf(shell === undefined)('finds none where the shell finds none', async () => {
    home(shell)
    expect([await lookForClaude(), await lookForAgy(), await lookForCodex(), await lookForOpenCode()]).toEqual([NOT_FOUND, NOT_FOUND, NOT_FOUND, NOT_FOUND])
  })
})

describe('a path set in Settings', () => {
  it.each(MANAGERS)('to a program of %s that does not answer is a program that is there', async (_name, file, code) => {
    const { put } = home()
    const bin = put('mine', standIn(file, code, '1.0.0'))
    expect([await lookForClaude(bin), await lookForAgy(bin), await lookForCodex(bin), await lookForOpenCode(bin)]).toEqual([THERE, THERE, THERE, THERE])
  })

  it('to nothing, to a folder, or to a file that may not be run, is not', async () => {
    const { dir, project } = home()
    writeFileSync(join(dir, 'plain'), 'echo 1.0.0')
    for (const path of [join(dir, 'gone'), project, join(dir, 'plain')]) {
      expect([await lookForClaude(path), await lookForAgy(path), await lookForCodex(path), await lookForOpenCode(path)]).toEqual([NOT_FOUND, NOT_FOUND, NOT_FOUND, NOT_FOUND])
    }
  })
})

describe('a chat that could not start', () => {
  const SESSION = asSessionId('11111111-2222-3333-4444-555555555555')

  async function endOfClaudeChat(bin: string | undefined, cwd: string): Promise<ChatState | undefined> {
    const states: ChatState[] = []
    const accounts = stubAccounts()
    const manager = new ChatManager({ chatOf: claudeChatOf({ claudeBin: () => bin, accounts }), accounts, onChange: (s) => { states.push(s) } })
    manager.start(SESSION, cwd)
    await expect.poll(() => states.at(-1)?.status).toBe('exited')
    return states.at(-1)
  }

  it.each(MANAGERS)('says what %s said, not that Claude was not found', async (_name, file, code) => {
    const { project, put } = home()
    const bin = put('claude', standIn(file, code, '2.1.360 (Claude Code)'))
    for (const program of [undefined, bin]) {
      expect(await endOfClaudeChat(program, project)).toMatchObject({ error: 'no version is set', errorCode: null })
    }
  })

  it('says that Claude was not found when the shell finds none', async () => {
    const { dir, project } = home()
    for (const program of [undefined, join(dir, 'gone')]) {
      expect((await endOfClaudeChat(program, project))?.errorCode).toBe('program-not-found')
    }
  })

  // OpenCode's runs under a shell of Apiary's that puts its rules in place.
  it.each([
    ['agy', () => antigravityDialect], ['opencode', () => openCodeDialect(openCodeStarts({ runs: openCodeRuns() }))],
  ])('says the same of %s, which speaks ACP', async (name, dialectOf) => {
    const { dir, project, put } = home()
    const failure = async (binary: string | null) => {
      const start = { dialect: dialectOf(), binary, noPathSearch: false, owner: 's1', isolation: null, cwd: project, mode: 'manual' } as const
      return new AcpClient({ transport: (await startAcp(start)).transport }).request('initialize').then(() => null, (e: unknown) => e)
    }
    for (const binary of [null, join(dir, 'gone')]) expect(await failure(binary)).toMatchObject({ code: 'program-not-found' })
    put(name, standIn('.tool-versions', 126, '1.6.3'))
    expect(await failure(null)).toMatchObject({ message: `${name} stopped (code 126)` })
  })

  it('says the same of Codex', async () => {
    const { project, put } = home()
    const failure = () => greetCodex(startCodexServer(codexAt(null), project, 's1').client).then(() => null, (e: unknown) => e)
    expect(await failure()).toMatchObject({ code: 'program-not-found' })
    put('codex', standIn('.tool-versions', 126, '0.180.0'))
    expect(await failure()).toMatchObject({ message: 'codex stopped (code 126)' })
  })
})

describe('asking the shell whether a program is there', () => {
  it('ends with the process it is asked for, so that quitting does not wait for a slow profile', async () => {
    const { dir, put } = home()
    put('claude', 'exit 126')
    // Quick for the program itself, and stuck for the question about it.
    writeFileSync(join(dir, '.profile'), 'export PATH="$HOME/my bin:/usr/bin:/bin"\nif [ -f "$HOME/ran" ]; then touch "$HOME/asked"; sleep 60; fi\ntouch "$HOME/ran"\n')
    const claude = spawnLoginShell({ command: { bin: 'claude', flags: [] }, cwd: dir, envRules: null, stdin: 'ignore', detached: true })
    await expect.poll(() => existsSync(join(dir, 'asked'))).toBe(true)
    await claude.stop(200)
    expect(await claude.exited).toEqual({ code: 126, signal: null })
  })
})
