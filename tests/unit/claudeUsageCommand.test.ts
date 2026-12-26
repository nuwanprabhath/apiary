import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAIN_ACCOUNT_ID, type AccountInfo } from '@shared/domain/accounts'
import { asAccountId } from '@shared/domain/ids'
import type { CreateExecOptions } from '../../src/main/exec/run'
import { parseUsageOutput } from '../../src/main/statusBar/claudeUsage/limits'
import { createUsageCommand, type UsageCommandDeps } from '../../src/main/statusBar/claudeUsage/usageCommand'
import { must } from './support/must'
import { execFailure, limitEntry, usageOutput } from './support/usageReport'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-usage-cmd-')))
  dirs.push(d)
  return d
}
const account = (id: string, email: string | null): AccountInfo => ({ id: asAccountId(id), label: id, email, isMain: id === 'main', signIn: null })
const MAIN = account(MAIN_ACCOUNT_ID, 'me@example.test')

describe('reading the /usage report', () => {
  const read = (limits: unknown[]) => {
    const report = parseUsageOutput(usageOutput(limits), 7)
    if (report.kind !== 'limits') throw new Error('expected limits')
    return report.limits
  }

  it('takes the 5-hour and weekly windows and names a model\'s own week', () => {
    expect(read([
      limitEntry('session', 12), limitEntry('weekly_all', 34),
      limitEntry('weekly_scoped', 56, { scope: { model: { display_name: 'Opus' }, surface: null } }),
    ])).toEqual({
      fetchedAt: 7,
      fiveHour: { utilization: 12, resetsAt: '2026-10-01T04:50:00.000Z' },
      sevenDay: { utilization: 34, resetsAt: '2026-10-01T04:50:00.000Z' },
      scoped: [{ label: '7-day Opus', utilization: 56, resetsAt: '2026-10-01T04:50:00.000Z' }],
    })
  })

  it('shows an unknown kind with a readable scope, and ignores any other and what is malformed', () => {
    expect(read([
      limitEntry('session', 130, { resets_at: 'soon' }), limitEntry('weekly_all', Number.NaN), limitEntry('monthly_mystery', 9), 'nonsense',
      limitEntry('monthly_scoped', 9, { group: 'monthly', resets_at: null, scope: { model: null, surface: 'Desktop' } }),
    ])).toEqual({ fetchedAt: 7, fiveHour: { utilization: 100 }, scoped: [{ label: 'Desktop', utilization: 9 }] })
  })

  it('reads past what a login profile printed, and says which version reported nothing', () => {
    expect(parseUsageOutput(`Welcome!\n{not json\n${usageOutput([limitEntry('session', 1)])}`, 7).kind).toBe('limits')
    expect(parseUsageOutput(usageOutput(null, '2.0.1'), 7)).toEqual({ kind: 'none', version: '2.0.1' })
    expect(parseUsageOutput(usageOutput([]), 7).kind).toBe('none')
    expect(parseUsageOutput('', 7)).toEqual({ kind: 'none', version: null })
  })
})

function command(over: Partial<UsageCommandDeps> = {}, answer: () => Promise<string> = async () => usageOutput([limitEntry('session', 5)])) {
  const runs: { options: CreateExecOptions; args: string[]; cwd: string }[] = []
  const folder = join(tmp(), 'claude-usage')
  const source = createUsageCommand({
    bin: () => null, searchPath: true, folder, launchEnv: () => ({}), allowed: () => true, found: () => true, looked: () => true, version: () => null, onAllowedChanged: () => () => {}, now: () => 7,
    makeExec: (options) => async (_file, args, cwd) => { runs.push({ options, args, cwd }); return answer() },
    ...over,
  })
  return { source, runs, folder }
}

describe('asking Claude Code', () => {
  it('runs /usage with no tools, hooks, MCP servers or saved session, in its own folder, with a time limit', async () => {
    const { source, runs, folder } = command()
    expect((await source.read(MAIN)).kind).toBe('limits')
    const run = must(runs[0])
    expect(run.args.at(-1)).toBe("exec 'claude' '-p' '/usage' '--output-format' 'stream-json' '--verbose' '--no-session-persistence' '--strict-mcp-config' '--tools' '' '--settings' '{\"disableAllHooks\":true}' < /dev/null")
    expect(run.cwd).toBe(folder)
    expect(existsSync(folder)).toBe(true)
    expect(run.options.timeoutMs).toBeLessThanOrEqual(60_000)
    // Without a name for the log, a failure would write the program's output there.
    expect(run.options.logAs).toBeDefined()
  })

  it('is never asked of a version known to be too old to report, whose answer to it nobody has seen', async () => {
    const old = command({ version: () => '2.1.357' })
    expect(await old.source.read(MAIN)).toEqual({ kind: 'none', version: '2.1.357' })
    expect(old.runs).toEqual([])
    const asked = ['2.1.358', '2.2.0', null].map((version) => command({ version: () => version }))
    await Promise.all(asked.map(({ source }) => source.read(MAIN)))
    expect(asked.map(({ runs }) => runs.length)).toEqual([1, 1, 1])
  })

  it('starts nothing while it is not allowed, or where no Claude Code may be looked for', async () => {
    const held = command({ allowed: () => false })
    expect(await held.source.read(MAIN)).toEqual({ kind: 'held' })
    const none = command({ searchPath: false })
    expect(await none.source.read(MAIN)).toEqual({ kind: 'missing' })
    expect([...held.runs, ...none.runs]).toEqual([])
  })

  it('a run that waited its turn is not started once the answer changed', async () => {
    let allowed = true
    const { source, runs } = command({ allowed: () => allowed }, async () => { allowed = false; return usageOutput(null) })
    const [, second] = await Promise.all([source.read(MAIN), source.read(MAIN)])
    expect(second).toEqual({ kind: 'held' })
    expect(runs).toHaveLength(1)
  })

  it('never runs two at once, and a failed one does not stop the next', async () => {
    let running = 0
    let most = 0
    let n = 0
    const { source, runs } = command({}, async () => {
      running++
      most = Math.max(most, running)
      await new Promise((r) => { setImmediate(r) })
      running--
      if (n++ === 0) throw execFailure({ code: 1 })
      return usageOutput(null)
    })
    const answers = await Promise.allSettled([source.read(MAIN), source.read(account('work', null)), source.read(MAIN)])
    expect(answers.map((a) => a.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
    expect([runs.length, most]).toEqual([3, 1])
  })

  it('runs under the account, by its folder\'s own login when it has one and its sign-in token when it does not', async () => {
    const launchEnv = (id: string): Record<string, string> => ({ CLAUDE_CONFIG_DIR: `/accounts/${id}`, CLAUDE_CODE_OAUTH_TOKEN: 'made-up' })
    const { source, runs } = command({ launchEnv })
    await source.read(account('work', 'w@example.test'))
    await source.read(account('ci', null))
    expect(runs.map((r) => r.options.env)).toEqual([
      { CLAUDE_CONFIG_DIR: '/accounts/work' },
      { CLAUDE_CONFIG_DIR: '/accounts/ci', CLAUDE_CODE_OAUTH_TOKEN: 'made-up' },
    ])
  })

  it('says what went wrong without repeating the program\'s output', async () => {
    const failing = (cause: { code?: number; killed?: boolean }) => command({}, async () => { throw execFailure(cause) }).source.read(MAIN)
    await expect(failing({ killed: true })).rejects.toThrow('Claude Code took too long to report usage.')
    await expect(failing({ code: 1 })).rejects.toThrow('Claude Code could not report usage (exit 1).')
  })

  it('says that Claude Code is missing only when there is no such program', async () => {
    const ending = (code: number, bin: string) => command({ bin: () => bin }, async () => { throw execFailure({ code }) }).source.read(MAIN)
    expect(await ending(127, '/nowhere/claude')).toEqual({ kind: 'missing' })
    await expect(ending(127, process.execPath)).rejects.toThrow('Claude Code could not report usage (exit 127).')
    await expect(ending(126, process.execPath)).rejects.toThrow('Claude Code could not report usage (exit 126).')
  })

  it('starts the program set in Settings through the real shell, with nothing waiting on its input', async () => {
    const dir = tmp()
    const bin = join(dir, "my 'claude'")
    writeFileSync(join(dir, 'out.jsonl'), usageOutput([limitEntry('session', 21)]))
    writeFileSync(bin, `#!/bin/sh\ncat > '${dir}/stdin'\nprintf '%s\\n' "$@" > '${dir}/args'\npwd > '${dir}/cwd'\ncat '${dir}/out.jsonl'\n`)
    chmodSync(bin, 0o755)
    const { source, folder } = command({ bin: () => bin, makeExec: undefined })
    expect(await source.read(MAIN)).toMatchObject({ kind: 'limits', limits: { fiveHour: { utilization: 21 } } })
    expect(readFileSync(join(dir, 'args'), 'utf8').split('\n').slice(0, 2)).toEqual(['-p', '/usage'])
    expect(readFileSync(join(dir, 'cwd'), 'utf8').trim()).toBe(folder)
    expect(await command({ bin: () => join(dir, 'gone'), makeExec: undefined }).source.read(MAIN)).toEqual({ kind: 'missing' })
  })
})
