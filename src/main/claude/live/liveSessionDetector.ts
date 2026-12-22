import { UUID_PATTERN } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { createExec, type ExecFn } from '../../exec/run'
import { log } from '../../log/logger'
import { sessionFilesIn, type ClaudeFileStatus } from '../claudeSessionFile'

/** The shared exec wrapper at this module's own 5s timeout and 8MB buffer (a `ps -eo` listing on a busy machine is far larger than a git command's
 *  output). Injectable so `tests/unit/liveSessionDetector.test.ts` can pin the "ps failed, degrade
 *  to nothing live" contract without a real `ps`. `cwd` is unused by `ps`, so `process.cwd()` is
 *  passed through unconditionally. */
const psExec: ExecFn = createExec({ timeoutMs: 5000, maxBuffer: 8 * 1024 * 1024, scope: 'live-sessions' })

/** A running claude and the session it is on. */
export interface LiveClaude {
  sessionId: string
  pid: number
  /** What started it, as its session file says (`claude-vscode`, `cli`, `sdk-cli`); null when only `ps` knows it. */
  entrypoint: string | null
  status: ClaudeFileStatus | null
  /** Apiary, or something Apiary runs (a terminal, a chat, a resident), started it. */
  own: boolean
}

interface ProcessRow { pid: number; ppid: number; runningMs: number; args: string }

const RESUME = new RegExp(`--resume[=\\s]+(${UUID_PATTERN})`)
/** Its claude writes to a new session, not the one `--resume` names. */
const FORKS = /\s--fork-session(\s|$)/
/** The executable must actually be claude — not a shell that merely mentions it. */
const IS_CLAUDE = /(^|\/)claude(\s|$)/
/** For a pid Claude Code keeps a file for: also `node …/claude`, a path with a space in it, and an install run from its package folder. */
const MAY_BE_CLAUDE = /(^|\/)claude(\s|$)|claude-code/
/** How much later than its file's `startedAt` a process may seem to have started before the pid is taken as reused. */
const REUSED_AFTER_MS = 60_000

/** `ps`'s elapsed time, `[[dd-]hh:]mm:ss`, in ms; 0 when it is not one. */
function elapsedMs(etime: string): number {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime)
  if (m === null) return 0
  const [days = 0, hours = 0, minutes = 0, seconds = 0] = m.slice(1).map((v) => Number(v ?? 0))
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000
}

/** `ps -eo pid=,ppid=,etime=,args=` output, by pid. */
function parseProcesses(psOutput: string): Map<number, ProcessRow> {
  const rows = new Map<number, ProcessRow>()
  for (const line of psOutput.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (m === null) continue
    const [, pid = '', ppid = '', etime = '', args = ''] = m
    rows.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), runningMs: elapsedMs(etime), args })
  }
  return rows
}

/** Whether `pid` is `self` or below it. */
function isBelow(rows: ReadonlyMap<number, ProcessRow>, pid: number, self: number): boolean {
  const seen = new Set<number>()
  for (let at: number | undefined = pid; at !== undefined && !seen.has(at); at = rows.get(at)?.ppid) {
    if (at === self) return true
    seen.add(at)
  }
  return false
}

export interface DetectLiveOptions {
  /** Every account's config root, whose `sessions/<pid>.json` files are read. */
  configRoots: () => Iterable<string>
  /** Injected in tests. */
  exec?: ExecFn
  selfPid?: number
  now?: () => number
}

/**
 * Every running claude whose session is known: from Claude Code's own file for the process, and,
 * for one with no file (older versions write none), from the `--resume <id>` in its arguments. A
 * file counts only while its pid is a claude that was running when the file was written. Empty when
 * `ps` is unavailable or restricted: nothing is known to be live then.
 */
export async function detectLiveClaudes(options: DetectLiveOptions): Promise<LiveClaude[]> {
  const self = options.selfPid ?? process.pid
  const now = (options.now ?? Date.now)()
  let rows: Map<number, ProcessRow>
  try {
    rows = parseProcesses(await (options.exec ?? psExec)('ps', ['-eo', 'pid=,ppid=,etime=,args='], process.cwd()))
  } catch (e) {
    log.warn('live-sessions', 'could not list processes, so no session counts as running', { error: errorMessage(e).slice(0, 120) })
    return []
  }
  const files = await sessionFilesIn(options.configRoots(), (pid) => MAY_BE_CLAUDE.test(rows.get(pid)?.args ?? ''))
  const live = new Map<number, LiveClaude>()
  for (const f of files) {
    const startedAt = now - (rows.get(f.pid)?.runningMs ?? 0)
    if (f.startedAt !== null && startedAt > f.startedAt + REUSED_AFTER_MS) continue
    live.set(f.pid, { sessionId: f.sessionId, pid: f.pid, entrypoint: f.entrypoint, status: f.status, own: isBelow(rows, f.pid, self) })
  }
  for (const { pid, args } of rows.values()) {
    const sessionId = RESUME.exec(args)?.[1]
    if (live.has(pid) || sessionId === undefined || FORKS.test(args) || !IS_CLAUDE.test(args.split(/\s+/)[0] ?? '')) continue
    live.set(pid, { sessionId, pid, entrypoint: null, status: null, own: isBelow(rows, pid, self) })
  }
  return [...live.values()]
}
