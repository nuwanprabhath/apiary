/** How an agy terminal is started and read. */
import { basename } from 'node:path'
import { asSessionId, UUID_PATTERN, type SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import type { ExecFn } from '../../exec/run'
import { log } from '../../log/logger'
import type { ProviderLaunch, TerminalLaunch, TerminalRequest } from '../types'
import { agyProgram, type AgyProgram } from './runAgy'

export interface AntigravityLaunchDeps extends AgyProgram {
  /** Runs `ps`, to find an `agy` Apiary did not start. */
  exec: ExecFn
}

const CONVERSATION = '--conversation'
/** A terminal opened on an existing session is keyed by its id. */
const OPENED_ON = new RegExp(`^${UUID_PATTERN}$`, 'i')

function agyTerminal(deps: AntigravityLaunchDeps, { intent, policy }: TerminalRequest): TerminalLaunch {
  if (policy !== null) throw new Error("Antigravity cannot be held to this session's restrictions")
  if (intent.kind === 'fork') throw new Error('Antigravity cannot fork a session')
  const flags = intent.kind === 'resume' ? [CONVERSATION, intent.sessionId] : []
  // No `--settings`: the person's own apply. `PtyManager` keeps Claude's values from it.
  return { command: { bin: agyProgram(deps), flags }, env: {} }
}

interface Row { ppid: number; args: string }

function processTable(ps: string): Map<number, Row> {
  const rows = new Map<number, Row>()
  for (const line of ps.split('\n')) {
    const found = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (found !== null) rows.set(Number(found[1]), { ppid: Number(found[2]), args: found[3] ?? '' })
  }
  return rows
}

function startedByApiary(rows: ReadonlyMap<number, Row>, pid: number): boolean {
  const seen = new Set<number>()
  for (let at: number | undefined = pid; at !== undefined && !seen.has(at); at = rows.get(at)?.ppid) {
    if (at === process.pid) return true
    seen.add(at)
  }
  return false
}

/** The program itself, directly or under an interpreter: not a shell or a search that only mentions it. */
function runsAgy(args: string, binary: string | null): boolean {
  if (binary !== null && args.startsWith(`${binary} `)) return true
  const [first = '', second = ''] = args.split(/\s+/)
  return basename(first) === 'agy' || (basename(first) === 'node' && basename(second).startsWith('agy'))
}

function namesConversation(args: string, sessionId: SessionId): boolean {
  return args.includes(`${CONVERSATION} ${sessionId}`) || args.includes(`${CONVERSATION}=${sessionId}`)
}

async function heldElsewhere(deps: AntigravityLaunchDeps, sessionId: SessionId): Promise<boolean> {
  let rows: Map<number, Row>
  try {
    rows = processTable(await deps.exec('ps', ['-eo', 'pid=,ppid=,args='], '/'))
  } catch (e) {
    log.warn('live-sessions', 'could not list processes, so no agy counts as running', { error: errorMessage(e).slice(0, 120) })
    return false
  }
  return [...rows].some(([pid, { args }]) => namesConversation(args, sessionId) && runsAgy(args, deps.binary()) && !startedByApiary(rows, pid))
}

export function createAntigravityLaunch(deps: AntigravityLaunchDeps): ProviderLaunch {
  return {
    terminal: (request) => agyTerminal(deps, request),
    // A new terminal's conversation is found by `ConversationSync`: agy does not say which it is on.
    sessionOf: ({ ptyId }) => (OPENED_ON.test(ptyId) ? { sessionId: asSessionId(ptyId), name: null, nameIsUser: false, status: null } : null),
    heldElsewhere: (sessionId) => heldElsewhere(deps, sessionId),
  }
}
