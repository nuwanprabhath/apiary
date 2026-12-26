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
 * `buildChatCommand`) and every `spawnLoginShell` in `main/claude`, `main/chat` and
 * `main/terminals`, `main/residents` and `main/providers` must sit in a function that also hands the account's environment on: an
 * `envFor(` / `launchEnv(` / `claudeEnv(` call, or an `extraEnv`. The functions are found by their
 * indentation (a class method at two spaces, a top-level function at none), so a call in a nested
 * closure counts toward the method around it.
 */
const DIRS = ['src/main/claude', 'src/main/chat', 'src/main/terminals', 'src/main/residents', 'src/main/providers']
const STARTS = /\b(buildResumeCommand|buildNewSessionCommand|buildChatCommand|spawnLoginShell)\(/
const ENV = /\b(envFor\(|launchEnv\(|claudeEnv\(|extraEnv)/
/** The functions that start a `claude` and do not pass an account's environment on. */
export function startsWithoutAccount(source: string): string[] {
  return functionsOf(source)
    .filter((fn) => STARTS.test(fn.text) && !ENV.test(fn.text))
    // The builders' own definitions and their import lines are not calls.
    .filter((fn) => fn.text.split('\n').some((l) => STARTS.test(l) && !/^\s*(import|export function)/.test(l)))
    .map((fn) => `${fn.header} (line ${String(fn.from)})`)
}

/** Starts `agy`, which has no Claude account and is given no Claude value at all. */
const STARTS_AGY = 'src/main/providers/acp/acpProcess.ts'

describe('every claude Apiary starts runs under an account', () => {
  const files = walk(DIRS, ['.ts'], (rel) => rel === STARTS_AGY)

  it('leaves out only a file that can start no claude', () => {
    expect(readFileSync(join(ROOT, STARTS_AGY), 'utf8')).not.toMatch(/build\w*Command|'claude'|claudeBin/)
  })

  it('scans the files that start claude', () => {
    expect(files).toContain('src/main/terminals/terminalService.ts')
    expect(files).toContain('src/main/chat/chatManager.ts')
    expect(files).toContain('src/main/claude/claudeOneShot.ts')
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
