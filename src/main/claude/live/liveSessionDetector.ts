import { UUID_PATTERN } from '@shared/domain/ids'
import type { ProcessTable } from '../../exec/processTable'
import { sessionFilesIn, type ClaudeFileStatus } from '../claudeSessionFile'

export interface LiveClaude {
  sessionId: string
  pid: number
  /** What started it, as its session file says (`claude-vscode`, `cli`, `sdk-cli`); null when only `ps` knows it. */
  entrypoint: string | null
  status: ClaudeFileStatus | null
  /** Apiary, or something Apiary runs (a terminal, a chat, a resident), started it. */
  own: boolean
}

const RESUME = new RegExp(`--resume[=\\s]+(${UUID_PATTERN})`)
/** Its claude writes to a new session, not the one `--resume` names. */
const FORKS = /\s--fork-session(\s|$)/
/** The executable must actually be claude — not a shell that merely mentions it. */
const IS_CLAUDE = /(^|\/)claude(\s|$)/
/** For a pid Claude Code keeps a file for: also `node …/claude`, a path with a space in it, and an install run from its package folder. */
const MAY_BE_CLAUDE = /(^|\/)claude(\s|$)|claude-code/
/** How much later than its file's `startedAt` a process may seem to have started before the pid is taken as reused. */
const REUSED_AFTER_MS = 60_000

/**
 * Every claude in `table` whose session is known: from Claude Code's own file for the process, and,
 * for one with no file (older versions write none), from the `--resume <id>` in its arguments. A
 * file counts only while its pid is a claude that was running when the file was written. `configRoots`: every account's.
 */
export async function claudesIn(table: ProcessTable, configRoots: () => Iterable<string>, now = Date.now()): Promise<LiveClaude[]> {
  const { rows } = table
  const files = await sessionFilesIn(configRoots(), (pid) => MAY_BE_CLAUDE.test(rows.get(pid)?.args ?? ''))
  const live = new Map<number, LiveClaude>()
  for (const f of files) {
    const startedAt = now - (rows.get(f.pid)?.runningMs ?? 0)
    if (f.startedAt !== null && startedAt > f.startedAt + REUSED_AFTER_MS) continue
    live.set(f.pid, { sessionId: f.sessionId, pid: f.pid, entrypoint: f.entrypoint, status: f.status, own: table.isOwn(f.pid) })
  }
  for (const { pid, args } of rows.values()) {
    const sessionId = RESUME.exec(args)?.[1]
    if (live.has(pid) || sessionId === undefined || FORKS.test(args) || !IS_CLAUDE.test(args.split(/\s+/)[0] ?? '')) continue
    live.set(pid, { sessionId, pid, entrypoint: null, status: null, own: table.isOwn(pid) })
  }
  return [...live.values()]
}
