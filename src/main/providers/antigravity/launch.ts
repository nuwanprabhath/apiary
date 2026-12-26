/** How an agy terminal is started and read, and which conversations its programs are on. */
import { basename } from 'node:path'
import type { AgentLaunch, AgentProcesses, AgentTerminalRequest } from '../agent'
import type { TerminalLaunch } from '../types'
import { agyProgram, type AgyProgram } from './runAgy'

const CONVERSATION = '--conversation'

function agyTerminal(deps: AgyProgram, { intent, policy }: AgentTerminalRequest): TerminalLaunch {
  if (policy !== null) throw new Error("Antigravity cannot be held to this session's restrictions")
  if (intent.kind === 'fork') throw new Error('Antigravity cannot fork a session')
  const flags = intent.kind === 'resume' ? [CONVERSATION, intent.nativeId] : []
  // No `--settings`: the person's own apply.
  return { command: { bin: agyProgram(deps), flags }, env: {} }
}

export function createAntigravityLaunch(deps: AgyProgram): AgentLaunch {
  return {
    terminal: (request) => agyTerminal(deps, request),
    // A new terminal's conversation is found by `ConversationSync`: agy does not say which it is on.
    sessionOf: ({ openedOn }) => (openedOn === null ? null : { nativeId: openedOn, name: null, nameIsUser: false, status: null }),
  }
}

/** The program itself, directly or under an interpreter: not a shell or a search that only mentions it. */
function runsAgy(args: string, binary: string | null): boolean {
  if (binary !== null && `${args} `.startsWith(`${binary} `)) return true
  const [first = '', second = ''] = args.split(/\s+/)
  return basename(first) === 'agy' || (basename(first) === 'node' && basename(second).startsWith('agy'))
}

const NAMED = new RegExp(`\\s${CONVERSATION}[= ](\\S+)`, 'g')

export function createAntigravityProcesses({ binary }: Pick<AgyProgram, 'binary'>): AgentProcesses {
  return {
    scan: (table) => Promise.resolve([...table.rows.values()].flatMap(({ pid, args }) => {
      if (!runsAgy(args, binary())) return []
      const named = [...args.matchAll(NAMED)].map(([, nativeId = '']) => nativeId)
      return (named.length > 0 ? named : [null]).map((nativeId) => ({ nativeId, pid, own: table.isOwn(pid) }))
    })),
  }
}
