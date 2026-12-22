import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PtySessionInfo } from '@shared/api'
import { recordedClaudePids } from '../exec/processTree'

/**
 * Claude Code's own `<configRoot>/sessions/<pid>.json`: which session a running process is on, what
 * it is called, what started it and what it is doing. This is the only parser of it.
 */
export type ClaudeFileStatus = 'idle' | 'busy' | 'shell' | 'waiting'

export interface ClaudeSessionFile {
  pid: number
  sessionId: string
  name: string | null
  /** The user chose the name (`/rename`, `--name`). */
  nameIsUser: boolean
  /** What started the process: `claude-vscode`, `cli`, `sdk-cli`; null when the file does not say. */
  entrypoint: string | null
  /** Epoch ms. */
  startedAt: number | null
  status: ClaudeFileStatus | null
}

const FILE_STATUSES: readonly string[] = ['idle', 'busy', 'shell', 'waiting'] satisfies ClaudeFileStatus[]
const isFileStatus = (v: unknown): v is ClaudeFileStatus => typeof v === 'string' && FILE_STATUSES.includes(v)
const fileText = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

const sessionFile = (sessionsDir: string, pid: number): string => join(sessionsDir, `${String(pid)}.json`)

function parseSessionFile(raw: string, pid: number): ClaudeSessionFile | 'missing' | 'unreadable' {
  let data: unknown
  try { data = JSON.parse(raw) } catch { return 'unreadable' }
  if (typeof data !== 'object' || data === null) return 'missing'
  const d = data as Record<string, unknown>
  // A file left behind by an earlier process that had the same pid would name the wrong session.
  if (typeof d.pid === 'number' && d.pid !== pid) return 'missing'
  const sessionId = fileText(d.sessionId)
  if (sessionId === null) return 'missing'
  return {
    pid, sessionId, name: fileText(d.name),
    // Only a name the user gave (`/rename`, `--name`) is a title. A derived one ("reri-37") is a
    // label Claude made up, and would replace a perfectly good title with a worse one.
    nameIsUser: d.nameSource === 'user',
    entrypoint: fileText(d.entrypoint),
    startedAt: typeof d.startedAt === 'number' ? d.startedAt : null,
    status: isFileStatus(d.status) ? d.status : null,
  }
}

/**
 * `'missing'` is `ENOENT` only (or a file that names another process); `'unreadable'` is a
 * half-written file or any other read error, which a caller rides out rather than taking as "no session".
 */
export async function readSessionFile(sessionsDir: string, pid: number): Promise<ClaudeSessionFile | 'missing' | 'unreadable'> {
  let raw: string
  try {
    raw = await readFile(sessionFile(sessionsDir, pid), 'utf8')
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'
  }
  return parseSessionFile(raw, pid)
}

export function readSessionFileSync(sessionsDir: string, pid: number): ClaudeSessionFile | null {
  let raw: string
  try { raw = readFileSync(sessionFile(sessionsDir, pid), 'utf8') } catch { return null }
  const file = parseSessionFile(raw, pid)
  return typeof file === 'string' ? null : file
}

/** Every process's file under these config roots whose pid `alive` accepts. A folder or file that cannot be read adds nothing. */
export async function sessionFilesIn(configRoots: Iterable<string>, alive: (pid: number) => boolean): Promise<ClaudeSessionFile[]> {
  const found = new Map<number, ClaudeSessionFile>()
  await Promise.all([...new Set(configRoots)].map(async (root) => {
    const dir = join(root, 'sessions')
    const pids = (await recordedClaudePids(dir)).filter(alive)
    for (const file of await Promise.all(pids.map((pid) => readSessionFile(dir, pid)))) {
      if (typeof file !== 'string') found.set(file.pid, file)
    }
  }))
  return [...found.values()]
}

/**
 * What a pty's session looks like to the windows. `busy` and `shell` (running a command) are both
 * working, as Claude's own session list has them. `waiting` (a permission prompt) is neither: as idle
 * it would let a rename type into the prompt, so it is unknown here.
 */
export function ptyInfoOf(file: ClaudeSessionFile): PtySessionInfo {
  const { status } = file
  return {
    sessionId: file.sessionId, name: file.name, nameIsUser: file.nameIsUser,
    status: status === 'busy' || status === 'shell' ? 'busy' : status === 'idle' ? 'idle' : null,
  }
}
