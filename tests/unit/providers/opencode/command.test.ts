import { describe, expect, it } from 'vitest'
import { withoutStripped } from '../../../../src/main/exec/envRules'
import { loginShellInvocation } from '../../../../src/main/exec/loginShell'
import { OPENCODE_ASKS, OPENCODE_ENV, openCodeLaunch, openCodeTerminal } from '../../../../src/main/providers/opencode/command'
import { newOpenCodeId, OPENCODE_ID } from '../../../../src/main/providers/opencode/nativeId'

const START = { program: '/bin/opencode', config: '{"key":"sk-secret"}', seen: '' }
const ID = 'ses_6c1f0a2b3d4eAb12Cd34Ef56Gh'

describe('an OpenCode id', () => {
  it('is its own kind, and never a flag or two arguments', () => {
    expect([ID, 'ses_a'].every((id) => OPENCODE_ID.test(id))).toBe(true)
    for (const bad of ['', 'ses_', '--session', '-ses_a', 'ses_a b', 'ses_a;ls', 'ses_a\n', 'msg_1', 'x ses_a', '0199a213-81c0-7800-8aa1-bbab2a035a53']) expect(OPENCODE_ID.test(bad)).toBe(false)
  })

  it('made here has the shape of theirs, and a later one sorts first', () => {
    const [first, second] = [newOpenCodeId(1_800_000_000_000), newOpenCodeId(1_800_000_000_001)]
    expect(first).toMatch(/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/)
    expect(OPENCODE_ID.test(first)).toBe(true)
    expect(second < first).toBe(true)
  })
})

describe('the command lines', () => {
  it('a terminal is private, on the session in an argument of its own', () => {
    const { command } = openCodeTerminal(START, ID)
    expect(command).toMatchObject({ bin: '/bin/sh' })
    expect(typeof command === 'string' ? [] : command.flags.slice(-4)).toEqual(['/bin/opencode', '--standalone', '--session', ID])
  })

  it('every run that reaches a server is private too', () => {
    const { version, ...served } = OPENCODE_ASKS
    expect(version).toEqual(['--version'])
    for (const args of Object.values(served)) expect(args).toContain('--standalone')
  })

  it("the person's configuration is in no argument, where any program could read it", () => {
    const { command, env } = openCodeLaunch(START, ['acp'])
    expect(JSON.stringify(command)).not.toContain('sk-secret')
    expect(loginShellInvocation(command, { extraEnv: env, envRules: OPENCODE_ENV, parentEnv: {} }).args.join(' ')).not.toContain('sk-secret')
  })
})

describe('the environment', () => {
  it('keeps how the person signs in and where OpenCode keeps things, and drops what is not its own', () => {
    const kept = { ANTHROPIC_API_KEY: '1', OPENAI_API_KEY: '1', OPENCODE_API_KEY: '1', OPENCODE_CONFIG: '1', OPENCODE_DB: '1', XDG_DATA_HOME: '1', OPENCODE_CONFIG_CONTENT: '1', OPENCODE_CLAUDE_PATH: '1' }
    const dropped = { CLAUDE_CONFIG_DIR: '1', CLAUDE_CODE_OAUTH_TOKEN: '1', CLAUDECODE: '1', OPENCODE_SESSION_ID: '1', OPENCODE_TERMINAL: '1', OPENCODE_CLIENT: '1', OPENCODE_PASSWORD: '1', OPENCODE_SERVER_PASSWORD: '1', OPENCODE_PRINT_LOGS: '1' }
    expect(withoutStripped({ ...kept, ...dropped }, OPENCODE_ENV)).toEqual(kept)
  })
})
