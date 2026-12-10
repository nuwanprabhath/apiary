import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { functionsOf, judge, loadAllow, ROOT, staleReport, walk } from './allowlist'

/**
 * Prevents: a `claude` Apiary starts in a project with playbooks that never hears of them. The
 * person keeps playbooks for a project and a session there silently ignores them, because one
 * launch path (a fork, a respawn, a chat restart) forgot the flags.
 *
 * Every call to a command builder (`buildResumeCommand`, `buildNewSessionCommand`,
 * `buildChatCommand`) under `src/main`, and every `chats.start(` (a chat start through
 * `ChatManager`), must sit in a function that also asks the playbook launch: a `.prepare(` call.
 * `ChatManager.start` is the one pass-through: it builds the command from the `extra` its caller
 * prepared, so a function that destructures or passes `extra` from its options counts too.
 * Functions are found as in `claudeStartsWithAccount.test.ts`.
 */
const STARTS = /\b(buildResumeCommand|buildNewSessionCommand|buildChatCommand)\(|\bchats\.start\(/
const PLAYBOOKS = /\.prepare\(|\{ extra, \.\.\./
const BUILDERS = 'src/main/pty/resumeCommand.ts'

/** The functions that start a `claude` and do not ask for the playbook flags. */
export function startsWithoutPlaybooks(source: string): string[] {
  return functionsOf(source)
    .filter((fn) => STARTS.test(fn.text) && !PLAYBOOKS.test(fn.text))
    .filter((fn) => fn.text.split('\n').some((l) => STARTS.test(l) && !/^\s*(import|export function)/.test(l)))
    .map((fn) => fn.header)
}

describe('every claude Apiary starts asks for the playbook flags', () => {
  const files = walk(['src/main'], ['.ts'], (rel) => rel === BUILDERS)
  const ALLOW = 'claudeStartsWithPlaybooks.allow.json'

  it('scans the files that start claude', () => {
    expect(files).toContain('src/main/terminals/terminalService.ts')
    expect(files).toContain('src/main/chat/chatManager.ts')
    expect(files).toContain('src/main/chat/chatService.ts')
  })

  it('has no start without `prepare`, beyond the reasoned exceptions', () => {
    const found = files.flatMap((rel) => startsWithoutPlaybooks(readFileSync(join(ROOT, rel), 'utf8')).map((fn) => `${rel}: ${fn}`))
    const { unlisted, stale } = judge(found, loadAllow(ALLOW))
    expect(unlisted.map((k) => `${k} starts claude without asking \`playbooks.prepare(cwd, key)\`: pass its answer as the builder's \`extra\``)).toEqual([])
    expect(staleReport(ALLOW, stale)).toEqual([])
  })

  it('fires on a start that forgets `prepare`', () => {
    const missing = [
      'export class X {',
      '  async start(): Promise<void> {',
      "    this.pty.spawn({ command: buildResumeCommand('x', {}) })",
      '  }',
      '  restart(): void {',
      "    chats.start(id, cwd, {})",
      '  }',
      '}',
    ].join('\n')
    expect(startsWithoutPlaybooks(missing)).toEqual(['async start(): Promise<void> {', 'restart(): void {'])
    const asked = missing.replace("    this.pty.spawn", "    const extra = await this.playbooks.prepare(cwd, id)\n    this.pty.spawn")
    expect(startsWithoutPlaybooks(asked)).toEqual(['restart(): void {'])
  })
})
