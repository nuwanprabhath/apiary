import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { functionsOf, ROOT, walk } from './allowlist'

/**
 * Prevents: a `claude` that Apiary starts without an account's environment. A session that belongs
 * to the "work" account would then run, silently, under the main login (and write to its usage and
 * its Keychain item), and the settings that say which account a session uses would be decorative.
 *
 * Every call to a command builder (`buildResumeCommand`, `buildNewSessionCommand`,
 * `buildChatCommand`), every `spawnLoginShell` and every `loginShellInvocation` in `main/claude`,
 * `main/chat`, `main/terminals`, `main/residents`, `main/providers` and `main/statusBar` must sit in a function that also hands the account's environment on: an
 * `envFor(` / `launchEnv(` / `claudeEnv(` call, or an `extraEnv`. The functions are found by their
 * indentation (a class method at two spaces, a top-level function at none), so a call in a nested
 * closure counts toward the method around it.
 */
const DIRS = ['src/main/claude', 'src/main/chat', 'src/main/terminals', 'src/main/residents', 'src/main/providers', 'src/main/statusBar']
const STARTS = /\b(buildResumeCommand|buildNewSessionCommand|buildChatCommand|spawnLoginShell|loginShellInvocation)\(/
const ENV = /\b(envFor\(|launchEnv\(|claudeEnv\(|extraEnv)/
/** The functions that start a `claude` and do not pass an account's environment on. */
export function startsWithoutAccount(source: string): string[] {
  return functionsOf(source)
    .filter((fn) => STARTS.test(fn.text) && !ENV.test(fn.text))
    // The builders' own definitions and their import lines are not calls.
    .filter((fn) => fn.text.split('\n').some((l) => STARTS.test(l) && !/^\s*(import|export function)/.test(l)))
    .map((fn) => `${fn.header} (line ${String(fn.from)})`)
}

/** What a file needs to start a `claude`: a command builder, or the program's name or path. */
const NAMES_CLAUDE = /build\w*Command|'claude'|claudeBin|providers\.claude\b/
/** A file of another agent, which has no Claude account, as long as it can start no `claude`. */
const startsAnotherAgent = (rel: string, source: string): boolean =>
  /^src\/main\/providers\/(?!claude\/)[^/]+\//.test(rel) && !NAMES_CLAUDE.test(source)

describe('every claude Apiary starts runs under an account', () => {
  const files = walk(DIRS, ['.ts']).filter((rel) => !startsAnotherAgent(rel, readFileSync(join(ROOT, rel), 'utf8')))

  it('leaves out only another agent’s file that can start no claude', () => {
    const start = "spawnLoginShell({ command: { bin: 'agy', flags: [] } })"
    expect(files).not.toContain('src/main/providers/acp/acpProcess.ts')
    expect(startsAnotherAgent('src/main/providers/acp/acpProcess.ts', start)).toBe(true)
    expect(startsAnotherAgent('src/main/providers/acp/acpProcess.ts', start.replace('agy', 'claude'))).toBe(false)
    expect(startsAnotherAgent('src/main/providers/acp/acpProcess.ts', 'spawnLoginShell(buildChatCommand(id))')).toBe(false)
    expect(startsAnotherAgent('src/main/providers/claude/claudeLaunch.ts', start)).toBe(false)
    expect(startsAnotherAgent('src/main/providers/registry.ts', start)).toBe(false)
    expect(startsAnotherAgent('src/main/chat/chatManager.ts', start)).toBe(false)
  })

  it('scans the files that start claude', () => {
    expect(files).toContain('src/main/terminals/terminalService.ts')
    expect(files).toContain('src/main/chat/chatManager.ts')
    expect(files).toContain('src/main/claude/claudeOneShot.ts')
    expect(files).toContain('src/main/statusBar/claudeUsage/usageCommand.ts')
  })

  it('has no start without an account environment', () => {
    const bad = files.flatMap((rel) => startsWithoutAccount(readFileSync(join(ROOT, rel), 'utf8')).map((fn) => `${rel}: ${fn}`))
    expect(bad.map((b) => `${b} starts claude without the account's env: pass \`accounts.launchEnv(account)\` as the pty \`env\` or \`extraEnv\``)).toEqual([])
  })

  it('fires on a start that leaves the environment out', () => {
    const missing = [
      'export class X {',
      '  start(): void {',
      "    spawnLoginShell({ command: buildChatCommand('x'), cwd: '/' })",
      '  }',
      '}',
    ].join('\n')
    expect(startsWithoutAccount(missing)).toEqual(['start(): void { (line 2)'])
    expect(startsWithoutAccount(missing.replace("cwd: '/'", "cwd: '/', extraEnv: {}"))).toEqual([])
  })
})
