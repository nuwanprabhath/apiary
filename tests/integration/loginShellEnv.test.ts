import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import * as pty from 'node-pty'
import { loginShellInvocation, type EnvRules, type LoginShellCommand } from '../../src/main/exec/loginShell'
import { shellQuote } from '../../src/main/exec/shellQuote'
import { spawnLoginShell } from '../../src/main/exec/spawnLoginShell'

const RULES: EnvRules = { strip: [/^(CLAUDE|ANTHROPIC)/, /^CODEX_SANDBOX$/], keep: ['ANTHROPIC_MODEL'] }

/** Prints its pid, its arguments and its environment, then answers one line and waits. */
const AGENT = `#!/bin/sh
echo "pid=$$"
for a in "$@"; do printf 'arg=[%s]\\n' "$a"; done
if [ -t 0 ]; then echo tty=yes; fi
env
echo ready=yes
read -r line
echo "heard=$line"
exec cat
`

/** Every POSIX shell reads one of these; the values are set here and nowhere else. */
const PROFILE = `export ANTHROPIC_API_KEY=from-profile
export CLAUDE_CODE_USE_BEDROCK=1
export CODEX_SANDBOX=1
export CODEX_SANDBOX_NAME=kept
export ANTHROPIC_MODEL=kept
export n=mine
export NOTE='two
lines'
export PATH="$HOME/my bin:$PATH"
`

const FISH_PROFILE = `set -gx ANTHROPIC_API_KEY from-profile
set -gx CLAUDE_CODE_USE_BEDROCK 1
set -gx CODEX_SANDBOX 1
set -gx CODEX_SANDBOX_NAME kept
set -gx ANTHROPIC_MODEL kept
set -gx n mine
set -gx NOTE 'two
lines'
set -gx PATH "$HOME/my bin" $PATH
`

/** A home whose shell profile exports agent settings and puts a folder with a space on `PATH`. */
function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'login-env-'))
  mkdirSync(join(dir, 'my bin'))
  writeFileSync(join(dir, 'my bin', 'agent'), AGENT)
  chmodSync(join(dir, 'my bin', 'agent'), 0o755)
  for (const name of ['.profile', '.zprofile']) writeFileSync(join(dir, name), PROFILE)
  mkdirSync(join(dir, '.config', 'fish'), { recursive: true })
  writeFileSync(join(dir, '.config', 'fish', 'config.fish'), FISH_PROFILE)
  vi.stubEnv('HOME', dir)
  vi.stubEnv('ZDOTDIR', undefined)
  vi.stubEnv('XDG_CONFIG_HOME', undefined)
  vi.stubEnv('CLAUDE_CONFIG_DIR', '/inherited')
  return dir
}

afterEach(() => { vi.unstubAllEnvs() })

const find = (name: string): string | undefined =>
  ['/bin', ...(process.env.PATH ?? '').split(delimiter)].map((dir) => join(dir, name)).find((path) => existsSync(path))

async function run(shell: string, command: LoginShellCommand, cwd: string, envRules = RULES): Promise<{ lines: string[]; pid: number | undefined; signal: string | null }> {
  const proc = spawnLoginShell({ command, cwd, shell, envRules, settleOn: 'close' })
  let out = ''
  proc.child.stdout.setEncoding('utf8').on('data', (text: string) => {
    out += text
    if (text.includes('ready=yes')) proc.child.stdin.write('hello\n')
    if (out.includes('heard=')) proc.signal('SIGTERM')
  })
  const { signal } = await proc.exited
  return { lines: out.split('\n'), pid: proc.child.pid, signal }
}

const TEXT = ['--not-a-flag', "it's $HOME `x`", '', 'two\\']

describe.each(['sh', 'bash', 'zsh', 'fish'])('environment rules through %s', (name) => {
  const shell = find(name)

  it.skipIf(shell === undefined)('removes what the profile exports, and leaves PATH, arguments, stdin, the pid and signals alone', async () => {
    const dir = home()
    const { lines, pid, signal } = await run(shell ?? '', { bin: 'agent', flags: ['-p'], positional: TEXT }, dir)
    expect(lines.filter((l) => /^(CLAUDE|ANTHROPIC|CODEX)/.test(l)).sort()).toEqual(['ANTHROPIC_MODEL=kept', 'CODEX_SANDBOX_NAME=kept'])
    expect(lines).toEqual(expect.arrayContaining(['n=mine', 'NOTE=two', 'lines', 'heard=hello', `pid=${String(pid)}`]))
    expect(lines.filter((l) => l.startsWith('arg='))).toEqual(['-p', '--', ...TEXT].map((a) => `arg=[${a}]`))
    expect(signal).toBe('SIGTERM')
  })

  it.skipIf(shell === undefined)('does the same for a ready-made command, at a path with a space', async () => {
    const dir = home()
    const command = `exec ${[join(dir, 'my bin', 'agent'), ...TEXT].map(shellQuote).join(' ')}`
    const { lines, pid, signal } = await run(shell ?? '', command, dir)
    expect(lines.filter((l) => /^(CLAUDE|ANTHROPIC|CODEX)/.test(l)).sort()).toEqual(['ANTHROPIC_MODEL=kept', 'CODEX_SANDBOX_NAME=kept'])
    expect(lines.filter((l) => l.startsWith('arg='))).toEqual(TEXT.map((a) => `arg=[${a}]`))
    expect(lines).toContain(`pid=${String(pid)}`)
    expect(signal).toBe('SIGTERM')
  })
})

describe.each(['sh', 'bash', 'zsh', 'fish'])('no environment rules through %s', (name) => {
  const shell = find(name)

  it.skipIf(shell === undefined)('starts a program with its arguments, and hides nothing the profile exports', async () => {
    const dir = home()
    const { lines, pid } = await run(shell ?? '', { bin: 'agent', flags: ['-p'], positional: TEXT }, dir, { strip: [], keep: [] })
    expect(lines.filter((l) => l.startsWith('arg='))).toEqual(['-p', '--', ...TEXT].map((a) => `arg=[${a}]`))
    expect(lines).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY=from-profile', `pid=${String(pid)}`]))
  })
})

describe('environment rules', () => {
  it('hold in a terminal, which the program still owns', async () => {
    const dir = home()
    const { file, args, env } = loginShellInvocation({ bin: 'agent', flags: [] }, { shell: '/bin/sh', envRules: RULES })
    const child = pty.spawn(file, args, { cwd: dir, env, cols: 200 })
    const out = await new Promise<string>((resolve) => {
      let seen = ''
      child.onData((text) => { seen += text; if (seen.includes('ready=yes')) resolve(seen) })
    })
    child.kill()
    expect(out).toContain('tty=yes')
    expect(out).toContain(`pid=${String(child.pid)}`)
    expect(out).toContain('ANTHROPIC_MODEL=kept')
    expect(out).not.toMatch(/ANTHROPIC_API_KEY|CLAUDE|CODEX_SANDBOX=/)
  })

  it('start nothing when the environment cannot be read', () => {
    const { args } = loginShellInvocation({ bin: 'echo', flags: ['started'] }, { shell: '/bin/sh', envRules: RULES, parentEnv: {} })
    const [option = '', script = '', ...rest] = args.slice(args.indexOf('/bin/sh') + 1)
    const blind = script.replace('PATH=/usr/bin:/bin:$PATH', 'PATH=/nowhere')
    expect(blind).not.toBe(script)
    expect(() => execFileSync('/bin/sh', [option, blind, ...rest], { stdio: 'pipe', encoding: 'utf8' })).toThrow('Apiary could not check the environment')
  })
})
