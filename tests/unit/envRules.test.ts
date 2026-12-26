import { describe, expect, it } from 'vitest'
import { childEnv } from '../../src/main/exec/childEnv'
import { stripThenRun, withoutStripped, type EnvRules } from '../../src/main/exec/envRules'
import { loginShellInvocation, type LoginShellCommand } from '../../src/main/exec/loginShell'
import { ProcessIsolationService } from '../../src/main/exec/processIsolation'

const RULES: EnvRules = { strip: [/^(?:CLAUDE|ANTHROPIC)_/], keep: ['ANTHROPIC_MODEL'] }
const parentEnv = { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'secret-value', ANTHROPIC_MODEL: 'm', CLAUDECODE: '1' }

describe('a login shell given no rules', () => {
  const cases: [LoginShellCommand, string[]][] = [
    ["exec claude --resume 'a b'", ["exec claude --resume 'a b'"]],
    [{ bin: 'claude', flags: ['-p'] }, ['exec "$0" "$@"', 'claude', '-p']],
    [{ bin: '/my apps/claude', flags: ['-p'], positional: ['--x', '$(y)'] }, ['exec "$0" "$@"', '/my apps/claude', '-p', '--', '--x', '$(y)']],
  ]

  it.each(['/bin/sh', '/bin/bash', '/bin/zsh'])('is asked for exactly what it was before there were rules: %s', (shell) => {
    const extraEnv = { CLAUDE_CONFIG_DIR: '/account' }
    for (const [command, tail] of cases) {
      const before = JSON.stringify({ file: shell, args: ['-l', '-c', ...tail], env: childEnv(parentEnv, extraEnv) })
      for (const envRules of [null, { strip: [], keep: [] }, { strip: [], keep: ['PATH'] }]) {
        expect(JSON.stringify(loginShellInvocation(command, { shell, parentEnv, extraEnv, envRules }))).toBe(before)
      }
    }
  })
})

describe('fish given no rules', () => {
  const argsFor = (command: LoginShellCommand): string[] => loginShellInvocation(command, { shell: '/opt/homebrew/bin/fish', parentEnv, envRules: null }).args

  it('gets a program and its arguments through `$argv`, since it refuses `$0` and `$@`', () => {
    expect(argsFor({ bin: '/my apps/claude', flags: ['-p'], positional: ['--x', '$(y)'] }))
      .toEqual(['-l', '-c', 'exec $argv', '/my apps/claude', '-p', '--', '--x', '$(y)'])
  })

  it('reads a ready-made command as it is', () => {
    expect(argsFor("exec claude --resume 'a b'")).toEqual(['-l', '-c', "exec claude --resume 'a b'"])
  })
})

describe('environment rules', () => {
  it('remove what the shell inherits too, and win over what the launch adds', () => {
    const { env } = loginShellInvocation('exec agent', { shell: '/bin/sh', parentEnv, extraEnv: { CLAUDE_CONFIG_DIR: '/account', BROWSER: 'b' }, envRules: RULES })
    expect(env).toEqual({ PATH: '/usr/bin', TERM: 'xterm-256color', ANTHROPIC_MODEL: 'm', BROWSER: 'b' })
  })

  it('put no value in the arguments, which `ps` shows', () => {
    const { args } = loginShellInvocation({ bin: 'agent', flags: [] }, { shell: '/bin/sh', parentEnv, envRules: RULES })
    expect(args.join(' ')).not.toContain('secret-value')
  })

  it('reach a scoped process unchanged, after the `--` of systemd-run, which expands nothing in them', async () => {
    const isolation = new ProcessIsolationService({
      platform: 'linux', exec: () => Promise.resolve(''), setOomScore: null,
      probeSpawn: () => Promise.resolve({ pid: 7, stdout: '7\n', code: 0 }),
    })
    expect(await isolation.probe()).toBe(true)
    const inv = loginShellInvocation({ bin: 'agent', flags: [], positional: ['$HOME'] }, { shell: '/bin/bash', parentEnv, envRules: RULES })
    const { args } = isolation.launch(inv, { kind: 'chat', ref: 'x' })
    const dash = args.indexOf('--')
    expect(args.slice(0, dash)).toContain('--expand-environment=no')
    expect(args.slice(dash + 1)).toEqual([inv.file, ...inv.args])
  })

  it('keep a kept name whatever strips it', () => {
    expect(withoutStripped({ A_B: '1', A_C: '2', D: '3' }, { strip: [/^A_/, /B$/], keep: ['A_C'] })).toEqual({ A_C: '2', D: '3' })
  })

  it.each([
    /^claude_/i, /CLAUDE/g, /^A\w+/, /^A{2}/, /^(?!CLAUDE)/, /^A.*?B/, /^(A|)$/, /^(|A)$/, /A|/, /()/, /[^]/, /^[[.]/, /A'B/, /A\/B/,
  ])('refuse a pattern awk could read differently: %s', (rule) => {
    expect(() => stripThenRun({ strip: [rule], keep: [] }, ['agent'])).toThrow('must be plain')
  })

  it.each([/^(CLAUDE|ANTHROPIC)/, /^CODEX_(THREAD_ID|SANDBOX(_NETWORK_DISABLED)?)$/, /_API_KEY$/, /^OPENCODE_[A-Z_]+$/])('take the patterns agents need: %s', (rule) => {
    expect(() => stripThenRun({ strip: [rule], keep: [] }, ['agent'])).not.toThrow()
  })

  it('refuse to keep what is not a variable name', () => {
    expect(() => stripThenRun({ strip: [/^A/], keep: ['A|.*'] }, ['agent'])).toThrow('not a variable name')
  })
})
