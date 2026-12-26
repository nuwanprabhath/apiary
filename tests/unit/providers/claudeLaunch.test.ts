/**
 * What is Claude's alone when a terminal runs another provider's program: the `CLAUDE_*` and
 * `ANTHROPIC_*` values Apiary holds, Claude's pid list, and the Ctrl+Z guard.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asAccountId } from '@shared/domain/ids'
import type { ReapRule } from '../../../src/main/exec/processIsolation'
import type { AgentTerminalIntent } from '../../../src/main/providers/agent'
import { antigravityDialect } from '../../../src/main/providers/antigravity/dialect'
import { createClaudeLaunch } from '../../../src/main/providers/claude/claudeLaunch'
import { PtyManager, type SpawnOptions } from '../../../src/main/pty/ptyManager'
import type { LaunchPolicy } from '../../../src/main/pty/resumeCommand'

const spawned = vi.hoisted((): { env: Record<string, string> } => ({ env: {} }))
vi.mock('node-pty', () => ({
  spawn: (_file: string, _args: string[], options: { env: Record<string, string> }) => {
    spawned.env = options.env
    return { pid: 4242, onData: () => ({ dispose: () => {} }), onExit: () => ({ dispose: () => {} }), write: () => {}, resize: () => {}, kill: () => {} }
  },
}))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function terminals(): { pty: PtyManager; rules: ReapRule[] } {
  const rules: ReapRule[] = []
  const pty = new PtyManager(undefined, null, {
    launch: (invocation) => ({ ...invocation, unit: null }),
    started: () => {},
    ended: async () => null,
    onKilled: () => () => {},
    beforeKill: async (_pid, _unit, rule) => {
      rules.push(rule)
      return async () => {}
    },
    live: () => [],
  })
  return { pty, rules }
}

const ANOTHER = { provider: 'antigravity', envRules: antigravityDialect.env } as const

const start = (pty: PtyManager, extra: Pick<SpawnOptions, 'tui'> = {}, whose: typeof ANOTHER | { provider?: undefined } = {}): void => {
  pty.spawn({ id: 'p1', cwd: process.cwd(), command: { bin: 'tool', flags: [], positional: [] }, env: { ANTHROPIC_BASE_URL: 'https://example.test', CLAUDE_CONFIG_DIR: '/added' }, ...extra, ...whose })
}

const claudeValues = (): string[] => Object.keys(spawned.env).filter((key) => key.startsWith('CLAUDE_') || key.startsWith('ANTHROPIC_')).sort()

describe('a terminal of another provider', () => {
  it('another provider gets no Claude value', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test')
    vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '1')
    vi.stubEnv('HOME_MADE', 'kept')
    start(terminals().pty, { tui: true }, ANOTHER)
    expect(claudeValues()).toEqual([])
    expect(spawned.env.HOME_MADE).toBe('kept')
  })

  it('a Claude terminal keeps them', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test')
    start(terminals().pty, { tui: true })
    expect(claudeValues()).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CONFIG_DIR']))
  })

  it('a plain shell keeps them', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test')
    start(terminals().pty)
    expect(claudeValues()).toContain('ANTHROPIC_API_KEY')
  })

  it('ends all it started, not only what Claude recorded', async () => {
    const { pty, rules } = terminals()
    start(pty, {}, ANOTHER)
    await pty.killAndWait('p1', 1)
    expect(rules).toEqual(['agent'])
  })

  it('a suspended program is continued with its whole group', () => {
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    const { pty } = terminals()
    start(pty, { tui: true })
    pty.resume('p1')
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGCONT')
  })
})

describe('a restricted Claude terminal', () => {
  const launch = createClaudeLaunch({ claudeBin: () => undefined, accounts: { launchEnv: () => ({ ACCOUNT: 'a' }) }, configRootFor: () => '/c' })
  const policy: LaunchPolicy = { disallowedTools: ['Bash'], env: { GUARD: '1' }, settingsFile: '/guard.json' }
  const start = (intent: AgentTerminalIntent) => launch.terminal({ intent, cwd: '/w', account: asAccountId('a'), policy, extra: null })

  it('is resumed and forked with its restrictions', async () => {
    for (const kind of ['resume', 'fork'] as const) {
      const { command, env } = await start({ kind, nativeId: 'aaaaaaaa-0000-4000-8000-000000000001' })
      expect(command).toContain("--disallowedTools 'Bash' --settings '/guard.json'")
      expect(env).toEqual({ ACCOUNT: 'a', GUARD: '1' })
    }
  })

  it('is refused where its command has no place for them', () => {
    expect(() => start({ kind: 'new' })).toThrow('cannot be restricted')
  })
})
