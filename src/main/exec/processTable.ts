/** One reading of the machine's processes, for everything that asks in the same pass. */
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import { createExec, type ExecFn } from './run'

export interface ProcessRow {
  pid: number
  ppid: number
  runningMs: number
  /** The whole command line, as `ps` prints it: other programs' text, never to be trusted. */
  args: string
}

export interface ProcessTable {
  readonly rows: ReadonlyMap<number, ProcessRow>
  /** Apiary itself, or anything started below it, but for what a person runs in a shell tab. */
  isOwn(pid: number): boolean
  /** Below one of Apiary's shell tabs: the person's own, though Apiary started the shell. */
  isInShellTab(pid: number): boolean
}

/** Which processes are Apiary's. */
export interface OwnPids {
  self: number
  /** The shells of its shell tabs. */
  shellTabs: ReadonlySet<number>
}

const APIARY: OwnPids = { self: process.pid, shellTabs: new Set() }

/** A `ps` listing on a busy machine is megabytes long. */
const psExec: ExecFn = createExec({ timeoutMs: 5000, maxBuffer: 8 * 1024 * 1024, scope: 'live-sessions' })

/** `ps`'s elapsed time, `[[dd-]hh:]mm:ss`, in ms; 0 when it is not one. */
function elapsedMs(etime: string): number {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime)
  if (m === null) return 0
  const [days = 0, hours = 0, minutes = 0, seconds = 0] = m.slice(1).map((v) => Number(v ?? 0))
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000
}

/** `ps -eo pid=,ppid=,etime=,args=` output. */
export function parseProcessTable(ps: string, own: Partial<OwnPids> = {}): ProcessTable {
  const { self, shellTabs } = { ...APIARY, ...own }
  const rows = new Map<number, ProcessRow>()
  for (const line of ps.split('\n')) {
    // `s`: an argument may hold a line separator of Unicode's, which `.` stops at.
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/s.exec(line)
    if (m === null) continue
    const [, pid = '', ppid = '', etime = '', args = ''] = m
    rows.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), runningMs: elapsedMs(etime), args })
  }
  /** The nearest of Apiary's own above `pid`, itself included. */
  const under = (pid: number): 'apiary' | 'shell tab' | null => {
    const seen = new Set<number>()
    for (let at: number | undefined = pid; at !== undefined && !seen.has(at); at = rows.get(at)?.ppid) {
      if (shellTabs.has(at)) return 'shell tab'
      if (at === self) return 'apiary'
      seen.add(at)
    }
    return null
  }
  return { rows, isOwn: (pid) => under(pid) === 'apiary', isInShellTab: (pid) => under(pid) === 'shell tab' }
}

/** Why the processes could not be listed, which says nothing about what runs: no `ps` here at all, or it failed this time. */
export type Unlisted = 'no ps' | 'failed'

const noSuchProgram = (e: unknown): boolean => (e as { cause?: { code?: unknown } } | null)?.cause?.code === 'ENOENT'

export async function readProcessTable(own: Partial<OwnPids> = {}, exec: ExecFn = psExec): Promise<ProcessTable | Unlisted> {
  try {
    return parseProcessTable(await exec('ps', ['-eo', 'pid=,ppid=,etime=,args='], process.cwd()), own)
  } catch (e) {
    log.warn('live-sessions', 'could not list processes', { error: errorMessage(e).slice(0, 120) })
    return noSuchProgram(e) ? 'no ps' : 'failed'
  }
}
