/** How an OpenCode terminal is started and read, and which conversations its programs are on. */
import { basename } from 'node:path'
import type { AgentLaunch, AgentProcesses } from '../agent'
import { openCodeTerminal } from './command'
import { newOpenCodeId } from './nativeId'
import { requireKnownVersion } from './probe'
import { openCodeProgram, type OpenCodeProgram, type OpenCodeStarts } from './start'

export function createOpenCodeLaunch(program: OpenCodeProgram, starts: OpenCodeStarts, now: () => number): AgentLaunch {
  const newId = (): string => newOpenCodeId(now())
  return {
    terminal: async ({ intent, cwd, options }) => {
      if (intent.kind === 'fork') throw new Error('OpenCode\'s terminal cannot fork a session')
      const [rules] = await Promise.all([starts.rulesFor(options?.permissionMode ?? 'manual', cwd), requireKnownVersion(program)])
      return openCodeTerminal({ program: openCodeProgram(program), ...rules }, intent.nativeId ?? newId())
    },
    newId,
    // Its rules say the mode. A model or an effort has no flag, and nobody has seen whether its configuration's reaches a session.
    takes: ['permissionMode'],
    sessionOf: ({ openedOn }) => (openedOn === null ? null : { nativeId: openedOn, name: null, nameIsUser: false, status: null }),
  }
}

/** The program itself, directly or under an interpreter: not a shell or a search that only mentions it. Its arguments; null for another. */
function openCodeArguments(args: string, binary: string | null): string[] | null {
  const after = (line: string): string[] | null => (binary !== null && `${line} `.startsWith(`${binary} `) ? line.slice(binary.length + 1).split(/\s+/) : null)
  const [first = '', second = '', ...rest] = args.split(/\s+/)
  const interpreted = ['node', 'bun'].includes(basename(first))
  const own = after(args) ?? (interpreted ? after(args.slice(first.length).trimStart()) : null)
  if (own !== null) return own
  if (basename(first) === 'opencode') return [second, ...rest]
  return interpreted && basename(second) === 'opencode' ? rest : null
}

/** Commands that answer and end, on no session. */
const ON_NO_SESSION = new Set([
  '--version', '-v', '--help', '-h', 'api', 'auth', 'debug', 'mcp', 'models', 'pair', 'plugin', 'reload', 'service', 'session', 'stats', 'uninstall', 'update', 'upgrade',
])
/** The server OpenCode's own terminals share, which stays when they are closed: who uses it runs beside it. */
const isSharedServer = (given: readonly string[]): boolean => given[0] === 'serve' && given.includes('--service')

export function createOpenCodeProcesses({ binary }: Pick<OpenCodeProgram, 'binary'>): AgentProcesses {
  return {
    scan: (table) => Promise.resolve([...table.rows.values()].flatMap(({ pid, args }) => {
      const given = openCodeArguments(args, binary())
      if (given === null || ON_NO_SESSION.has(given[0] ?? '') || isSharedServer(given)) return []
      const options = given.includes('--') ? given.slice(0, given.indexOf('--')) : given
      const named = /\s(?:--session|-s)[= ](\S+)/.exec(` ${options.join(' ')}`)?.[1]
      // A chat, a server and a terminal started without `--session` do not say which.
      return [{ nativeId: named ?? null, pid, own: table.isOwn(pid) }]
    })),
  }
}
